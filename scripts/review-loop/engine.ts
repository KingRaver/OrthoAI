/**
 * The engine: a state machine of plain steps. The model call is the only part that differs between runners.
 *
 *   prepare  -> prompt files for both reviewers (one per batch)
 *   ingest   -> a reply file, checked against the schema
 *   cross    -> prompt files asking each reviewer to judge changes only the other one proposed
 *   decide   -> the decision rules in core.ts
 *   apply    -> checked patches, saved copy first
 *   audit    -> the list the user checks, then the stop rule
 *
 * Nothing here calls a model, a shell, git or the network.
 */
import fs from 'fs';
import path from 'path';
import { buildAuditList, evaluateAudit, renderAuditMarkdown, type AuditVerdict } from './audit';
import { ReplySchema, crossCheckRequests, decide, changeKey, type Change, type Decision, type Reply, type Reviewer } from './core';
import type { Finding, Job } from './job';
import { applyDecisions, type AppliedRecord } from './patch';
import { Run, sha256, type RunState } from './run';

export class NotCalibrated extends Error {}

export interface EngineContext<Doc> {
  run: Run;
  job: Job<Doc>;
  /** The one file the engine may change. Must be on the run's allowlist. */
  targetFile: string;
  auditSeed: number;
}

export function readDoc<Doc>(file: string): Doc {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Doc;
}

export function serializeDoc(doc: unknown): string {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export function batchesOf<Doc>(doc: Doc, job: Job<Doc>): Array<{ id: string; itemIds: string[] }> {
  const ids = job
    .itemsOf(doc)
    .filter((item) => !job.reviewable || job.reviewable(item))
    .map((item) => job.itemId(item));
  const batches: Array<{ id: string; itemIds: string[] }> = [];
  for (let i = 0; i < ids.length; i += job.batchSize) {
    batches.push({ id: `b${String(batches.length + 1).padStart(2, '0')}`, itemIds: ids.slice(i, i + job.batchSize) });
  }
  return batches;
}

const REPLY_RULES = [
  'Reply with ONE JSON object and nothing else (no code fence, no commentary):',
  '{"reviewer":"<A or B>","batch":"<batch id>","changes":[{"itemId","path","op","old","new","category","reason","confidence"}],"verdicts":[{"key","verdict":"accept|reject","reason"}]}',
  'op is one of replace, add, remove, setText. path is a dot path inside the item (for example expected.redFlags).',
  'old must be the exact current text. category is safety, clinical, wording or structure. confidence is 0 to 1.',
  'Propose a change only if you are sure it is needed. Never propose a change that removes protection for the patient.',
  'Do not use tools. Do not read files. Judge only the text below.',
].join('\n');

function proposePrompt<Doc>(job: Job<Doc>, doc: Doc, reviewer: Reviewer, batch: { id: string; itemIds: string[] }, findings: Finding[] = []): string {
  const items = job.itemsOf(doc).filter((item) => batch.itemIds.includes(job.itemId(item)));
  // fixed-check ERRORS for this batch (rule-based, not opinions): the reviewers are asked to fix these
  const errors = findings.filter((f) => f.severity === 'error' && f.itemId && batch.itemIds.includes(f.itemId));
  return [
    `# Review task (reviewer ${reviewer}, batch ${batch.id}, job ${job.name})`,
    '',
    job.reviewerBrief,
    '',
    REPLY_RULES,
    `Use "reviewer":"${reviewer}" and "batch":"${batch.id}". Leave "verdicts" empty.`,
    '',
    ...(errors.length > 0
      ? ['## Fixed-check errors in these items (found by rules; propose a change that fixes each one)', ...errors.map((f) => `- ${f.itemId}: ${f.code}: ${f.message}`), '']
      : []),
    '## Items',
    ...items.map((item) => job.renderItem(item)),
  ].join('\n');
}

function crossPrompt<Doc>(job: Job<Doc>, doc: Doc, reviewer: Reviewer, batchId: string, requests: Change[]): string {
  return [
    `# Cross-check (reviewer ${reviewer}, batch ${batchId}, job ${job.name})`,
    '',
    job.reviewerBrief,
    '',
    REPLY_RULES,
    `Use "reviewer":"${reviewer}" and "batch":"${batchId}". Leave "changes" empty. Give one verdict per change below, using its key.`,
    'Reject a change if it is wrong, unsafe, unnecessary, or makes a term too generic. Accept only if you agree it is correct.',
    '',
    '## Changes proposed by the other reviewer',
    ...requests.map((c) =>
      [
        `- key: ${changeKey(c)}`,
        `  item: ${c.itemId} | ${c.op} ${c.path} | category ${c.category}`,
        `  old: ${c.old ?? '(none)'}`,
        `  new: ${c.new ?? '(none)'}`,
        `  reason: ${c.reason}`,
      ].join('\n'),
    ),
    '',
    '## Items concerned',
    ...job
      .itemsOf(doc)
      .filter((item) => requests.some((c) => c.itemId === job.itemId(item)))
      .map((item) => job.renderItem(item)),
  ].join('\n');
}

function requireState(run: Run): RunState {
  const state = run.loadState();
  if (!state) throw new Error('run not started');
  return state;
}

/** Every step except status and reading refuses a stopped run, so no later step can reopen it or change what the stop put back. */
function requireOpenState(run: Run): RunState {
  const state = requireState(run);
  if (state.status === 'stopped') throw new Error(`run stopped: ${state.stoppedBecause}`);
  return state;
}

export function startRun<Doc>(ctx: EngineContext<Doc>, limits: { maxRounds: number; maxAgentCalls: number }): RunState {
  const existing = ctx.run.loadState();
  if (existing) return existing;
  const state: RunState = {
    job: ctx.job.name,
    target: ctx.targetFile,
    round: 0,
    status: 'new',
    agentCalls: 0,
    maxRounds: limits.maxRounds,
    maxAgentCalls: limits.maxAgentCalls,
    repliesDone: [],
  };
  ctx.run.saveState(state);
  ctx.run.log({ event: 'start', job: ctx.job.name, target: ctx.targetFile });
  return state;
}

/** Step 1: saves a copy of the target, runs the fixed checks, and writes the proposal prompts for both reviewers. */
export function prepare<Doc>(ctx: EngineContext<Doc>): { files: string[]; findings: number } {
  const { run, job } = ctx;
  const state = requireOpenState(run);
  if (state.round >= state.maxRounds) throw new Error(`round limit ${state.maxRounds} reached`);
  const doc = readDoc<Doc>(ctx.targetFile);
  const round = state.round + 1;
  run.backupTarget(ctx.targetFile, round);
  const findings = job.checks(doc);
  const files: string[] = [];
  for (const batch of batchesOf(doc, job)) {
    for (const reviewer of ['A', 'B'] as const) {
      const file = path.join(run.roundDir(round), 'prompts', `${reviewer}-${batch.id}-propose.md`);
      run.write(file, proposePrompt(job, doc, reviewer, batch, findings));
      files.push(file);
    }
  }
  run.write(path.join(run.roundDir(round), 'findings.json'), JSON.stringify(findings, null, 2));
  state.round = round;
  state.status = 'prepared';
  state.repliesDone = [];
  run.saveState(state);
  run.log({ event: 'prepare', round, prompts: files.length, findings: findings.length, hash: sha256(fs.readFileSync(ctx.targetFile, 'utf8')) });
  return { files, findings: findings.length };
}

/** Step 2: checks a reply against the schema and stores it. A bad reply is refused and nothing is stored. */
export function ingest<Doc>(ctx: EngineContext<Doc>, kind: 'propose' | 'cross', raw: string): Reply {
  try {
    return ingestChecked(ctx, kind, raw);
  } catch (error) {
    // a refused reply stores nothing, but it is on the record
    ctx.run.log({ event: 'ingest-refused', kind, reason: error instanceof Error ? error.message : String(error), replyHash: sha256(raw) });
    throw error;
  }
}

function ingestChecked<Doc>(ctx: EngineContext<Doc>, kind: 'propose' | 'cross', raw: string): Reply {
  const { run, job } = ctx;
  const state = requireOpenState(run);
  if (state.agentCalls >= state.maxAgentCalls) throw new Error(`agent call limit ${state.maxAgentCalls} reached`);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('reply is not valid JSON');
  }
  const parsed = ReplySchema.safeParse(json);
  if (!parsed.success) throw new Error(`reply does not match the schema: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  const reply = parsed.data;
  const doc = readDoc<Doc>(ctx.targetFile);
  const batch = batchesOf(doc, job).find((b) => b.id === reply.batch);
  if (!batch) throw new Error(`unknown batch ${reply.batch}`);
  if (job.normalizePath) for (const change of reply.changes) change.path = job.normalizePath(change.path);
  for (const change of reply.changes) {
    if (!batch.itemIds.includes(change.itemId)) throw new Error(`change refers to ${change.itemId}, which is not in batch ${batch.id}`);
  }
  if (kind === 'propose' && reply.verdicts.length > 0) throw new Error('a proposal reply must not contain verdicts');
  if (kind === 'cross' && reply.changes.length > 0) throw new Error('a cross-check reply must not contain changes');
  const name = `${reply.reviewer}-${reply.batch}-${kind}.json`;
  run.write(path.join(run.roundDir(state.round), 'replies', name), JSON.stringify(reply, null, 2));
  state.agentCalls += 1;
  if (!state.repliesDone.includes(name)) state.repliesDone.push(name);
  state.status = 'ingested';
  run.saveState(state);
  run.log({ event: 'ingest', round: state.round, reply: name, changes: reply.changes.length, verdicts: reply.verdicts.length });
  return reply;
}

function loadReplies(run: Run, round: number): Reply[] {
  const dir = path.join(run.roundDir(round), 'replies');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ReplySchema.parse(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))));
}

function proposalsOf(replies: Reply[], kindFilter: (r: Reply) => boolean): Record<Reviewer, Change[]> {
  const out: Record<Reviewer, Change[]> = { A: [], B: [] };
  for (const reply of replies.filter(kindFilter)) out[reply.reviewer].push(...reply.changes);
  return out;
}

/** Step 3: writes cross-check prompts for changes that only one reviewer proposed. */
export function writeCrossChecks<Doc>(ctx: EngineContext<Doc>): string[] {
  const { run, job } = ctx;
  const state = requireOpenState(run);
  const doc = readDoc<Doc>(ctx.targetFile);
  const replies = loadReplies(run, state.round);
  const files: string[] = [];
  for (const batch of batchesOf(doc, job)) {
    const proposals = proposalsOf(replies, (r) => r.batch === batch.id && r.changes.length >= 0 && r.verdicts.length === 0);
    const needs = crossCheckRequests(proposals);
    for (const reviewer of ['A', 'B'] as const) {
      if (needs[reviewer].length === 0) continue;
      const file = path.join(run.roundDir(state.round), 'prompts', `${reviewer}-${batch.id}-cross.md`);
      run.write(file, crossPrompt(job, doc, reviewer, batch.id, needs[reviewer]));
      files.push(file);
    }
  }
  run.log({ event: 'cross-prompts', round: state.round, prompts: files.length });
  return files;
}

/** Step 4: applies the decision rules to everything ingested this round. */
export function decideRound<Doc>(ctx: EngineContext<Doc>): Decision[] {
  const { run, job } = ctx;
  const state = requireOpenState(run);
  const replies = loadReplies(run, state.round);
  const proposals = proposalsOf(replies, (r) => r.verdicts.length === 0);
  const verdicts: Record<Reviewer, Record<string, 'accept' | 'reject'>> = { A: {}, B: {} };
  for (const reply of replies) for (const v of reply.verdicts) verdicts[reply.reviewer][v.key] = v.verdict;
  const decisions = decide({ proposals, verdicts }, job.policy);
  run.write(path.join(run.roundDir(state.round), 'decisions.json'), JSON.stringify(decisions, null, 2));
  state.status = 'decided';
  run.saveState(state);
  const count = (o: string) => decisions.filter((d) => d.outcome === o).length;
  run.log({ event: 'decide', round: state.round, apply: count('apply'), blocked: count('blocked'), unresolved: count('unresolved') });
  return decisions;
}

/** The reviewers must have been measured on planted errors, with this exact brief, and passed every safety type. */
export function assertCalibrated<Doc>(ctx: EngineContext<Doc>, state: RunState): void {
  const cal = state.calibration;
  if (!cal) throw new NotCalibrated('not calibrated: run calibrate-prepare, ingest the replies, then calibrate-score (or start with --uncalibrated)');
  if ('override' in cal) return;
  if (cal.briefHash !== sha256(ctx.job.reviewerBrief)) throw new NotCalibrated('the reviewer brief changed since calibration: calibrate again');
  if (!cal.safetyOk) throw new NotCalibrated(`a safety error type missed its pass mark (${cal.notTrusted.join(', ')}): changes are not applied automatically`);
}

/** Step 5: applies the decisions through the checked patch step and writes the target file. */
export function applyRound<Doc>(ctx: EngineContext<Doc>): { applied: number; skipped: number; records: AppliedRecord[] } {
  const { run, job } = ctx;
  const state = requireOpenState(run);
  assertCalibrated(ctx, state);
  const decisions = JSON.parse(fs.readFileSync(path.join(run.roundDir(state.round), 'decisions.json'), 'utf8')) as Decision[];
  const before = fs.readFileSync(ctx.targetFile, 'utf8');
  // Running apply again on the same round keeps what was already applied: those decisions are not repeated, and their records stay.
  const appliedFile = path.join(run.roundDir(state.round), 'applied.json');
  const previous: AppliedRecord[] = fs.existsSync(appliedFile) ? (JSON.parse(fs.readFileSync(appliedFile, 'utf8')) as AppliedRecord[]) : [];
  const done = new Set(previous.filter((r) => r.status === 'applied').map((r) => r.decision.key));
  const { doc, records: fresh } = applyDecisions(
    readDoc<Doc>(ctx.targetFile),
    decisions.filter((d) => !done.has(d.key)),
    job,
  );
  const records = [...previous.filter((r) => r.status === 'applied'), ...fresh];
  const after = serializeDoc(doc);
  run.write(ctx.targetFile, after);
  run.write(appliedFile, JSON.stringify(records, null, 2));
  for (const record of fresh) {
    run.log({
      event: 'change',
      round: state.round,
      status: record.status,
      why: record.why,
      key: record.decision.key,
      proposedBy: record.decision.proposedBy,
      category: record.decision.change.category,
      reason: record.decision.change.reason,
      hashBefore: sha256(before),
      hashAfter: sha256(after),
    });
  }
  state.status = 'applied';
  run.saveState(state);
  const applied = records.filter((r) => r.status === 'applied').length;
  return { applied, skipped: records.length - applied, records };
}

/** Step 6: writes the audit list for the user. */
export function writeAudit<Doc>(ctx: EngineContext<Doc>): { file: string; always: number; sample: number } {
  const { run, job } = ctx;
  const state = requireOpenState(run);
  const records = JSON.parse(fs.readFileSync(path.join(run.roundDir(state.round), 'applied.json'), 'utf8')) as AppliedRecord[];
  const uncalibrated = state.calibration && 'override' in state.calibration;
  const built = buildAuditList(records, job, ctx.auditSeed + state.round);
  // an uncalibrated run is audited in full
  const entries = uncalibrated
    ? records.filter((r) => r.status === 'applied').map((record) => ({ key: record.decision.key, record, why: 'always' as const }))
    : built;
  const file = path.join(run.roundDir(state.round), 'audit.md');
  run.write(file, renderAuditMarkdown(entries));
  run.write(path.join(run.roundDir(state.round), 'audit.json'), JSON.stringify(entries.map((e) => ({ key: e.key, why: e.why })), null, 2));
  state.status = 'audit-pending';
  run.saveState(state);
  return { file, always: entries.filter((e) => e.why === 'always').length, sample: entries.filter((e) => e.why === 'sample').length };
}

/** Step 7: the user's verdicts go through the stop rule. A stop puts the target back to its saved copy. */
export function finishAudit<Doc>(ctx: EngineContext<Doc>, verdicts: AuditVerdict[]) {
  const { run } = ctx;
  const state = requireOpenState(run);
  if (state.status !== 'audit-pending') throw new Error(`no audit is waiting: the run is "${state.status}"`);
  const listed = requiredAuditKeys(run, state.round);
  checkVerdictsCoverAudit(listed, verdicts);
  const result = evaluateAudit(verdicts);
  if (result.stop) {
    run.revertTarget(ctx.targetFile, state.round);
    state.status = 'stopped';
    state.stoppedBecause = result.reason;
    run.log({ event: 'stop', round: state.round, reason: result.reason, reverted: true });
  } else {
    state.status = 'done';
    run.log({ event: 'audit-passed', round: state.round, checked: result.checked, wrong: result.wrong });
  }
  run.saveState(state);
  return result;
}

/** The keys the audit list of this round asked the user to judge. */
function requiredAuditKeys(run: Run, round: number): string[] {
  const file = path.join(run.roundDir(round), 'audit.json');
  if (!fs.existsSync(file)) throw new Error('no audit list for this round: run the audit step first');
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ key: string }>).map((entry) => entry.key);
}

/** One verdict for each audit entry: nothing missing, nothing twice, nothing the list did not ask for. */
function checkVerdictsCoverAudit(listed: string[], verdicts: AuditVerdict[]): void {
  const seen = new Set<string>();
  const duplicate: string[] = [];
  for (const verdict of verdicts) {
    if (typeof verdict?.key !== 'string' || typeof verdict.ok !== 'boolean') throw new Error('each verdict needs a text "key" and a true/false "ok"');
    if (seen.has(verdict.key)) duplicate.push(verdict.key);
    seen.add(verdict.key);
  }
  if (duplicate.length > 0) throw new Error(`duplicate verdicts for: ${duplicate.join(', ')}`);
  const wanted = new Set(listed);
  const unknown = [...seen].filter((key) => !wanted.has(key));
  if (unknown.length > 0) throw new Error(`verdicts for changes that are not in the audit list: ${unknown.join(', ')}`);
  const missing = listed.filter((key) => !seen.has(key));
  if (missing.length > 0) throw new Error(`${missing.length} of ${listed.length} audit entries have no verdict: ${missing.join(', ')}`);
}
