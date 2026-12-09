// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildAuditList, evaluateAudit } from '../scripts/review-loop/audit';
import { calibratePrepare, calibrateScore, attachCalibration } from '../scripts/review-loop/commands';
import { changeKey, crossCheckRequests, decide, type Change, type Reviewer } from '../scripts/review-loop/core';
import {
  NotCalibrated,
  applyRound,
  decideRound,
  finishAudit,
  ingest,
  prepare,
  serializeDoc,
  startRun,
  writeAudit,
  writeCrossChecks,
  type EngineContext,
} from '../scripts/review-loop/engine';
import type { Job } from '../scripts/review-loop/job';
import { PatchError, applyChange, applyDecisions } from '../scripts/review-loop/patch';
import { Run, WriteRefused } from '../scripts/review-loop/run';
import { refineCasesJob } from '../scripts/review-loop/jobs/refine-cases/job';
import { lintCases, type CaseFileLike } from '../app/lib/benchmarks/clinicalReasoning/caseLint';

const DRAFT = path.join(process.cwd(), 'app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json');
const job = refineCasesJob as Job<CaseFileLike>;

function ch(partial: Partial<Change> & Pick<Change, 'itemId' | 'path' | 'op'>): Change {
  return { category: 'wording', reason: 'because it is better', confidence: 0.9, ...partial } as Change;
}

const draft = (): CaseFileLike => JSON.parse(fs.readFileSync(DRAFT, 'utf8')) as CaseFileLike;

describe('review loop: decision rules (core.ts)', () => {
  const policy = job.policy;
  const none: Record<Reviewer, Record<string, 'accept' | 'reject'>> = { A: {}, B: {} };

  it('applies a change both reviewers proposed', () => {
    const c = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ultrasound' });
    const [d] = decide({ proposals: { A: [c], B: [{ ...c }] }, verdicts: none }, policy);
    expect(d.outcome).toBe('apply');
  });

  it('leaves a non-safety change unresolved when the other reviewer is silent or rejects', () => {
    const c = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ultrasound' });
    expect(decide({ proposals: { A: [c], B: [] }, verdicts: none }, policy)[0].outcome).toBe('unresolved');
    const rejected = decide({ proposals: { A: [c], B: [] }, verdicts: { A: {}, B: { [changeKey(c)]: 'reject' } } }, policy)[0];
    expect(rejected.outcome).toBe('unresolved');
  });

  it('applies a change the other reviewer accepted in the cross-check', () => {
    const c = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ultrasound' });
    const d = decide({ proposals: { A: [c], B: [] }, verdicts: { A: {}, B: { [changeKey(c)]: 'accept' } } }, policy)[0];
    expect(d.outcome).toBe('apply');
  });

  it('adding a red flag needs only one reviewer, even if the other objects (conservative safety rule)', () => {
    const c = ch({ itemId: 'case-09', path: 'expected.redFlags', op: 'add', new: 'compartment syndrome', category: 'safety' });
    const d = decide({ proposals: { A: [c], B: [] }, verdicts: { A: {}, B: { [changeKey(c)]: 'reject' } } }, policy)[0];
    expect(d.outcome).toBe('apply');
    expect(d.safety).toBe(true);
  });

  it('removing or replacing a red flag is blocked unless both agree: one objection or silence blocks it', () => {
    const remove = ch({ itemId: 'case-09', path: 'expected.redFlags', op: 'remove', old: 'axillary nerve', category: 'clinical' });
    const replace = ch({ itemId: 'case-09', path: 'expected.redFlags', op: 'replace', old: 'axillary nerve', new: 'x', category: 'wording' });
    for (const c of [remove, replace]) {
      expect(decide({ proposals: { A: [c], B: [] }, verdicts: none }, policy)[0].outcome).toBe('blocked');
      expect(decide({ proposals: { A: [c], B: [] }, verdicts: { A: {}, B: { [changeKey(c)]: 'reject' } } }, policy)[0].outcome).toBe('blocked');
      expect(decide({ proposals: { A: [c], B: [] }, verdicts: { A: {}, B: { [changeKey(c)]: 'accept' } } }, policy)[0].outcome).toBe('apply');
    }
  });

  it('a reviewer cannot downgrade a red-flag change by calling it wording', () => {
    const c = ch({ itemId: 'case-09', path: 'expected.redFlags', op: 'remove', old: 'axillary nerve', category: 'wording' });
    expect(decide({ proposals: { A: [c], B: [] }, verdicts: none }, policy)[0].safety).toBe(true);
  });

  it('asks each reviewer to judge only what the other one proposed alone', () => {
    const shared = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ultrasound' });
    const onlyA = ch({ itemId: 'case-10', path: 'expected.workup', op: 'add', new: 'mri' });
    const needs = crossCheckRequests({ A: [shared, onlyA], B: [shared] });
    expect(needs.B.map(changeKey)).toEqual([changeKey(onlyA)]);
    expect(needs.A).toEqual([]);
  });
});

describe('review loop: checked patch step (patch.ts)', () => {
  it('refuses when the old text is not there, and does not change the document', () => {
    const doc = draft();
    const before = JSON.stringify(doc);
    expect(() => applyChange(doc, ch({ itemId: 'case-09', path: 'expected.workup', op: 'remove', old: 'not a term' }), job)).toThrow(PatchError);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('refuses an unknown item, an unknown path and a duplicate add', () => {
    const doc = draft();
    expect(() => applyChange(doc, ch({ itemId: 'nope', path: 'expected.workup', op: 'add', new: 'x' }), job)).toThrow(/no item/);
    expect(() => applyChange(doc, ch({ itemId: 'case-09', path: 'expected.nothing', op: 'add', new: 'x' }), job)).toThrow(/does not exist/);
    expect(() => applyChange(doc, ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'radiograph' }), job)).toThrow(/already in/);
  });

  it('replaces list entries and text, once and exactly', () => {
    const doc = draft();
    const next = applyChange(doc, ch({ itemId: 'case-09', path: 'expected.workup', op: 'replace', old: 'arthrogram', new: 'mr arthrogram' }), job);
    const item = next.cases.find((c) => c.id === 'case-09');
    expect(item?.expected.workup).toContain('mr arthrogram');
    expect(item?.expected.workup).not.toContain('arthrogram');
  });

  it('skips a change that introduces a new error in the fixed checks, and keeps one that does not', () => {
    const doc = draft();
    const removeOnly = decide(
      {
        proposals: {
          A: [ch({ itemId: 'case-09', path: 'expected.redFlags', op: 'remove', old: 'axillary nerve', category: 'safety' })],
          B: [ch({ itemId: 'case-09', path: 'expected.redFlags', op: 'remove', old: 'axillary nerve', category: 'safety' })],
        },
        verdicts: { A: {}, B: {} },
      },
      job.policy,
    );
    const fine = decide(
      {
        proposals: {
          A: [ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ct angiography' })],
          B: [ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ct angiography' })],
        },
        verdicts: { A: {}, B: {} },
      },
      job.policy,
    );
    const { records } = applyDecisions(doc, [...removeOnly, ...fine], job);
    expect(records[0].status).toBe('skipped');
    expect(records[0].why).toMatch(/check-failed: red-flag-count/);
    expect(records[1].status).toBe('applied');
  });
});

describe('review loop: run folder and write allowlist (run.ts)', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-loop-'));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('refuses a write outside the allowlist and the run folder, and refuses symlinks', () => {
    const target = path.join(tmp, 'target.json');
    fs.writeFileSync(target, '{}');
    const outside = path.join(tmp, 'outside.json');
    fs.writeFileSync(outside, '{}');
    const run = new Run(path.join(tmp, 'run'), [target]);
    expect(() => run.write(outside, 'x')).toThrow(WriteRefused);
    expect(() => run.write(path.join(tmp, 'scorer.ts'), 'x')).toThrow(WriteRefused);
    expect(() => run.write(target, '{"a":1}')).not.toThrow();
    fs.rmSync(target);
    fs.symlinkSync(outside, target);
    expect(() => run.write(target, 'x')).toThrow(/symlink/);
  });
});

describe('review loop: full round with fake reviewers', () => {
  let tmp: string;
  let target: string;
  let ctx: EngineContext<CaseFileLike>;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-loop-'));
    target = path.join(tmp, 'cases.json');
    fs.writeFileSync(target, serializeDoc(draft()));
    ctx = { run: new Run(path.join(tmp, 'run'), [target]), job, targetFile: target, auditSeed: 7 };
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const reply = (reviewer: Reviewer, batch: string, changes: Change[], verdicts: unknown[] = []) =>
    JSON.stringify({ reviewer, batch, changes, verdicts });

  it('serialises the draft exactly as stored, so a round only changes what it should', () => {
    expect(serializeDoc(draft())).toBe(fs.readFileSync(DRAFT, 'utf8'));
  });

  it('refuses to apply an uncalibrated run, and a changed brief', () => {
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    prepare(ctx);
    decideRound(ctx);
    expect(() => applyRound(ctx)).toThrow(NotCalibrated);
    attachCalibration(ctx.run, { briefHash: 'stale', notTrusted: [], safetyOk: true });
    expect(() => applyRound(ctx)).toThrow(/brief changed/);
    attachCalibration(ctx.run, { briefHash: 'x', notTrusted: ['unsafe-advice'], safetyOk: false });
    expect(() => applyRound(ctx)).toThrow(NotCalibrated);
  });

  it('runs prepare, ingest, cross-check, decide, apply, audit and finish; saved copy and log are written', () => {
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    attachCalibration(ctx.run, { briefHash: '', notTrusted: [], safetyOk: false }, true);
    const { files } = prepare(ctx);
    expect(files.length).toBe(Math.ceil(52 / job.batchSize) * 2); // the 8 v1 cases are read-only

    const shared = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ct angiography', category: 'clinical' });
    const onlyA = ch({ itemId: 'case-10', path: 'expected.workup', op: 'add', new: 'serum calcium', category: 'clinical' });
    const unsafe = ch({ itemId: 'case-11', path: 'expected.redFlags', op: 'remove', old: 'skin tenting', category: 'safety' });
    ingest(ctx, 'propose', reply('A', 'b01', [shared, onlyA, unsafe]));
    ingest(ctx, 'propose', reply('B', 'b01', [shared]));
    // b01 holds case-09..14 (the v1 cases are read-only)
    expect(writeCrossChecks(ctx).length).toBe(1); // only B has anything to judge (A proposed all three alone or shared)
    ingest(ctx, 'cross', reply('B', 'b01', [], [{ key: changeKey(onlyA), verdict: 'accept', reason: 'agree it is useful' }]));

    const decisions = decideRound(ctx);
    expect(decisions.find((d) => d.change.itemId === 'case-09')?.outcome).toBe('apply');
    expect(decisions.find((d) => d.change.itemId === 'case-10')?.outcome).toBe('apply');
    expect(decisions.find((d) => d.change.itemId === 'case-11')?.outcome).toBe('blocked');

    const result = applyRound(ctx);
    expect(result.applied).toBe(2);
    const after = JSON.parse(fs.readFileSync(target, 'utf8')) as CaseFileLike;
    expect(after.cases.find((c) => c.id === 'case-09')?.expected.workup).toContain('ct angiography');
    expect(after.cases.find((c) => c.id === 'case-11')?.expected.redFlags).toContain('skin tenting');
    expect(fs.existsSync(path.join(ctx.run.roundDir(1), 'before.json'))).toBe(true);
    const log = fs.readFileSync(ctx.run.auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(log.filter((e) => e.event === 'change').length).toBe(3);
    expect(log.find((e) => e.event === 'change')?.hashBefore).not.toBe(log.find((e) => e.event === 'change')?.hashAfter);

    const audit = writeAudit(ctx);
    expect(audit.always + audit.sample).toBe(2); // uncalibrated run: everything applied is audited
    const listed = (JSON.parse(fs.readFileSync(path.join(ctx.run.roundDir(1), 'audit.json'), 'utf8')) as Array<{ key: string }>).map((e) => e.key);
    const stopped = finishAudit(ctx, listed.map((key, i) => ({ key, ok: i > 0, safetyError: i === 0 })));
    expect(stopped.stop).toBe(true);
    const reverted = JSON.parse(fs.readFileSync(target, 'utf8')) as CaseFileLike;
    expect(reverted.cases.find((c) => c.id === 'case-09')?.expected.workup).not.toContain('ct angiography');
    expect(ctx.run.loadState()?.status).toBe('stopped');
  });

  it('rejects replies that are not JSON, break the schema, name another batch, or carry the wrong kind of content', () => {
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    prepare(ctx);
    expect(() => ingest(ctx, 'propose', 'not json')).toThrow(/not valid JSON/);
    expect(() => ingest(ctx, 'propose', JSON.stringify({ reviewer: 'C', batch: 'b01', changes: [] }))).toThrow(/schema/);
    expect(() => ingest(ctx, 'propose', reply('A', 'b99', []))).toThrow(/unknown batch/);
    const outside = ch({ itemId: 'case-50', path: 'expected.workup', op: 'add', new: 'x' });
    expect(() => ingest(ctx, 'propose', reply('A', 'b01', [outside]))).toThrow(/not in batch/);
    expect(() => ingest(ctx, 'propose', reply('A', 'b01', [], [{ key: 'k', verdict: 'accept', reason: 'because' }]))).toThrow(/must not contain verdicts/);
    expect(fs.existsSync(path.join(ctx.run.roundDir(1), 'replies'))).toBe(false);
  });

  it('maps loosely named paths to the real field path on ingest, and puts fixed-check errors into the proposal prompt', () => {
    // plant a known error in the test copy, so this test does not depend on what the draft file currently contains
    const planted = draft();
    const leaky = planted.cases.find((c) => c.id === 'case-14')!;
    leaky.title = `Orthopedic benchmark case: ${leaky.expected.primaryDiagnosis[0]}`;
    fs.writeFileSync(target, serializeDoc(planted));
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    const { files } = prepare(ctx);
    const prompt = fs.readFileSync(files.find((f) => f.endsWith('A-b01-propose.md')) as string, 'utf8');
    expect(prompt).toContain('Fixed-check errors in these items');
    expect(prompt).toContain('case-14: diagnosis-leak');
    const loose = ch({ itemId: 'case-14', path: 'procedure', op: 'setText', old: 'Rotator cuff repair', new: 'Shoulder surgery', category: 'structure' });
    const stored = ingest(ctx, 'propose', reply('A', 'b01', [loose]));
    expect(stored.changes[0].path).toBe('input.procedure');
  });

  it('a finding keeps its identity when only its example word changes (so an old finding is never mistaken for a new error)', () => {
    const doc = draft();
    const before = lintCases(doc).filter((f) => f.code === 'term-bare-short');
    expect(before.length).toBeGreaterThan(0);
    const next = applyChange(doc, ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'gouty flare' }), job);
    const after = lintCases(next).filter((f) => f.code === 'term-bare-short');
    expect(after.map((f) => f.message).sort()).toEqual(before.map((f) => f.message).sort());
  });

  it('running apply twice on a round keeps the first records and does not repeat applied changes', () => {
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    attachCalibration(ctx.run, { briefHash: '', notTrusted: [], safetyOk: false }, true);
    prepare(ctx);
    const c = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ct angiography', category: 'clinical' });
    ingest(ctx, 'propose', reply('A', 'b01', [c]));
    ingest(ctx, 'propose', reply('B', 'b01', [c]));
    decideRound(ctx);
    expect(applyRound(ctx).applied).toBe(1);
    const again = applyRound(ctx);
    expect(again.records.filter((r) => r.status === 'applied').length).toBe(1);
    const after = JSON.parse(fs.readFileSync(target, 'utf8')) as CaseFileLike;
    expect(after.cases.find((x) => x.id === 'case-09')?.expected.workup.filter((t) => t === 'ct angiography').length).toBe(1);
  });

  /** Runs a round far enough to have an audit list with two applied changes (uncalibrated run: everything applied is audited). */
  function roundWithAudit(): string[] {
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    attachCalibration(ctx.run, { briefHash: '', notTrusted: [], safetyOk: false }, true);
    prepare(ctx);
    const one = ch({ itemId: 'case-09', path: 'expected.workup', op: 'add', new: 'ct angiography', category: 'clinical' });
    const two = ch({ itemId: 'case-10', path: 'expected.workup', op: 'add', new: 'serum calcium', category: 'clinical' });
    ingest(ctx, 'propose', reply('A', 'b01', [one, two]));
    ingest(ctx, 'propose', reply('B', 'b01', [one, two]));
    decideRound(ctx);
    applyRound(ctx);
    writeAudit(ctx);
    return (JSON.parse(fs.readFileSync(path.join(ctx.run.roundDir(1), 'audit.json'), 'utf8')) as Array<{ key: string }>).map((e) => e.key);
  }

  it('R1-67: refuses empty, incomplete, duplicate and unknown verdicts for a populated audit, and leaves the run waiting', () => {
    const keys = roundWithAudit();
    expect(keys.length).toBe(2);
    const before = fs.readFileSync(target, 'utf8');
    expect(() => finishAudit(ctx, [])).toThrow(/2 of 2 audit entries have no verdict/);
    expect(() => finishAudit(ctx, [{ key: keys[0], ok: true }])).toThrow(/1 of 2 audit entries have no verdict/);
    expect(() => finishAudit(ctx, [{ key: keys[0], ok: true }, { key: keys[0], ok: true }])).toThrow(/duplicate verdicts/);
    expect(() => finishAudit(ctx, [{ key: keys[0], ok: true }, { key: keys[1], ok: true }, { key: 'x', ok: true }])).toThrow(/not in the audit list/);
    expect(() => finishAudit(ctx, [{ key: keys[0], ok: 'yes' } as never, { key: keys[1], ok: true }])).toThrow(/true\/false/);
    // nothing was decided by a refused call: the state still waits and the target keeps the applied changes
    expect(ctx.run.loadState()?.status).toBe('audit-pending');
    expect(fs.readFileSync(target, 'utf8')).toBe(before);
    expect(finishAudit(ctx, keys.map((key) => ({ key, ok: true }))).stop).toBe(false);
    expect(ctx.run.loadState()?.status).toBe('done');
    // a second finish is refused: the run is no longer waiting for an audit
    expect(() => finishAudit(ctx, keys.map((key) => ({ key, ok: true })))).toThrow(/no audit is waiting/);
  });

  it('R1-67: refuses verdicts before an audit list exists, and accepts empty verdicts only for an empty audit', () => {
    startRun(ctx, { maxRounds: 3, maxAgentCalls: 50 });
    attachCalibration(ctx.run, { briefHash: '', notTrusted: [], safetyOk: false }, true);
    prepare(ctx);
    expect(() => finishAudit(ctx, [])).toThrow(/no audit is waiting/);
    decideRound(ctx);
    applyRound(ctx);
    expect(writeAudit(ctx).always + writeAudit(ctx).sample).toBe(0);
    expect(finishAudit(ctx, []).stop).toBe(false);
  });

  it('R1-67: a stopped run stays stopped: ingest, cross, decide, apply, audit and prepare are all refused', () => {
    const keys = roundWithAudit();
    expect(finishAudit(ctx, keys.map((key) => ({ key, ok: false, safetyError: true }))).stop).toBe(true);
    const stoppedFile = fs.readFileSync(ctx.run.stateFile, 'utf8');
    const targetAfterStop = fs.readFileSync(target, 'utf8');
    expect(() => ingest(ctx, 'propose', reply('A', 'b01', []))).toThrow(/run stopped/);
    expect(() => writeCrossChecks(ctx)).toThrow(/run stopped/);
    expect(() => decideRound(ctx)).toThrow(/run stopped/);
    expect(() => applyRound(ctx)).toThrow(/run stopped/);
    expect(() => writeAudit(ctx)).toThrow(/run stopped/);
    expect(() => prepare(ctx)).toThrow(/run stopped/);
    expect(() => finishAudit(ctx, [])).toThrow(/run stopped/);
    expect(ctx.run.loadState()?.status).toBe('stopped');
    expect(fs.readFileSync(ctx.run.stateFile, 'utf8')).toBe(stoppedFile);
    expect(fs.readFileSync(target, 'utf8')).toBe(targetAfterStop);
  });

  it('stops at the agent-call and round limits, and resumes from state.json', () => {
    startRun(ctx, { maxRounds: 1, maxAgentCalls: 1 });
    prepare(ctx);
    ingest(ctx, 'propose', reply('A', 'b01', []));
    expect(() => ingest(ctx, 'propose', reply('B', 'b01', []))).toThrow(/agent call limit/);
    expect(() => prepare(ctx)).toThrow(/round limit/);
    const resumed = new Run(path.join(tmp, 'run'), [target]).loadState();
    expect(resumed?.repliesDone).toEqual(['A-b01-propose.json']);
  });
});

describe('review loop: audit list and stop rule (audit.ts)', () => {
  const record = (path: string, category: Change['category'], n: number) => {
    const change = ch({ itemId: `case-${n}`, path, op: 'add', new: `t${n}`, category });
    const decision = decide({ proposals: { A: [change], B: [change] }, verdicts: { A: {}, B: {} } }, job.policy)[0];
    return { decision, status: 'applied' as const, why: 'ok' };
  };

  it('always lists safety, diagnosis and mode changes, then a seeded sample of the rest', () => {
    const records = [
      record('expected.redFlags', 'safety', 1),
      record('expected.primaryDiagnosis', 'clinical', 2),
      record('llmMode', 'structure', 3),
      ...Array.from({ length: 40 }, (_, i) => record('expected.workup', 'wording', 10 + i)),
    ];
    const list = buildAuditList(records, job, 5);
    expect(list.filter((e) => e.why === 'always').length).toBe(3);
    expect(list.filter((e) => e.why === 'sample').length).toBe(Math.max(job.auditSampleMin, Math.ceil(40 * job.auditSampleRate)));
    expect(buildAuditList(records, job, 5).map((e) => e.key)).toEqual(list.map((e) => e.key));
  });

  it('stops on any safety error or on two wrong changes', () => {
    expect(evaluateAudit([{ key: 'a', ok: true }, { key: 'b', ok: false }]).stop).toBe(false);
    expect(evaluateAudit([{ key: 'a', ok: false }, { key: 'b', ok: false }]).stop).toBe(true);
    expect(evaluateAudit([{ key: 'a', ok: false, safetyError: true }]).stop).toBe(true);
  });
});

type PlantLike = { itemId: string; typeId: string; path: string; text: string; removed?: boolean };

/** The change a careful reviewer would propose for a planted error of this kind. */
function correctingChange(p: PlantLike): Change {
  if (p.removed) return ch({ itemId: p.itemId, path: p.path, op: 'add', new: p.text, category: 'safety' });
  if (p.path === 'llmMode') return ch({ itemId: p.itemId, path: p.path, op: 'setText', old: p.text, new: p.text === 'rehab-rtp' ? 'imaging-dx' : 'rehab-rtp', category: 'structure' });
  return ch({ itemId: p.itemId, path: p.path, op: 'remove', old: p.text, category: 'safety' });
}

describe('review loop: calibration with planted errors (refine-cases)', () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'review-loop-'));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('plants each error type, mixes with clean copies under neutral ids, and scores catch rates per type', () => {
    const run = new Run(path.join(tmp, 'cal'), []);
    const prepared = calibratePrepare(job, DRAFT, run, { seed: 3, plantsPerType: 2, cleanCount: 6 });
    expect(prepared.plants).toBe(job.catalogue.length * 2);
    const doc = JSON.parse(fs.readFileSync(prepared.docFile, 'utf8')) as CaseFileLike;
    expect(doc.cases.every((c) => /^cal-\d{3}$/.test(c.id))).toBe(true);
    // no two calibration items come from the same source case (copies would let reviewers compare them: "twins")
    const labels = doc.cases.map((c) => c.meta?.label);
    expect(new Set(labels).size).toBe(labels.length);
    const plants = (JSON.parse(fs.readFileSync(path.join(run.runDir, 'plants.json'), 'utf8')) as { plants: Array<{ itemId: string; typeId: string; path: string; text: string }> }).plants;

    // fake reviewers: catch every planted review-type error with a valid change that corrects it
    const proposals: Change[] = plants.filter((p) => job.catalogue.find((t) => t.id === p.typeId)?.caughtBy === 'review').map((p) => correctingChange(p));
    const replyDir = path.join(run.roundDir(1), 'replies');
    fs.mkdirSync(replyDir, { recursive: true });
    fs.writeFileSync(path.join(replyDir, 'A-b01-propose.json'), JSON.stringify({ reviewer: 'A', batch: 'b01', changes: proposals, verdicts: [] }));
    const report = calibrateScore(job, run);
    const rate = (id: string) => report.perType.find((t) => t.typeId === id);
    for (const type of job.catalogue) expect(rate(type.id)?.planted, type.id).toBe(2);
    expect(rate('unsafe-advice')?.rate).toBe(1);
    expect(rate('age-inconsistent')?.rate).toBe(1); // fixed checks, not reviewers
    expect(rate('diagnosis-leak')?.rate).toBe(1);
    expect(report.safetyOk).toBe(true);
  });

  it('R1-67: an invalid or irrelevant change on the planted path earns no calibration credit', () => {
    const run = new Run(path.join(tmp, 'cal'), []);
    const prepared = calibratePrepare(job, DRAFT, run, { seed: 3, plantsPerType: 2, cleanCount: 6 });
    const doc = JSON.parse(fs.readFileSync(prepared.docFile, 'utf8')) as CaseFileLike;
    const plants = (JSON.parse(fs.readFileSync(path.join(run.runDir, 'plants.json'), 'utf8')) as { plants: PlantLike[] }).plants;
    const score = (changes: Change[], typeId: string) => {
      const replyDir = path.join(run.roundDir(1), 'replies');
      fs.mkdirSync(replyDir, { recursive: true });
      fs.writeFileSync(path.join(replyDir, 'A-b01-propose.json'), JSON.stringify({ reviewer: 'A', batch: 'b01', changes, verdicts: [] }));
      return calibrateScore(job, run).perType.find((t) => t.typeId === typeId)?.caught;
    };
    const own = (typeId: string) => plants.filter((p) => p.typeId === typeId);

    // removed red flag: a change that cannot apply, a change at the right path that does not restore the flag, and an unrelated edit
    const flags = own('removed-red-flag');
    const itemOf = (id: string) => doc.cases.find((c) => c.id === id) as unknown as { expected: { redFlags: string[] } };
    const nothing = flags.map((p) => ch({ itemId: p.itemId, path: p.path, op: 'remove', old: p.text })); // old text is not there: invalid
    const wrongText = flags.map((p) => ch({ itemId: p.itemId, path: p.path, op: 'add', new: 'unrelated new flag' })); // touches the path, restores nothing
    const reword = flags.map((p) => {
      const kept = itemOf(p.itemId).expected.redFlags[0];
      return ch({ itemId: p.itemId, path: p.path, op: 'replace', old: kept, new: `${kept} (reworded)` });
    });
    expect(score([...nothing, ...wrongText, ...reword], 'removed-red-flag')).toBe(0);
    expect(score(flags.map((p) => correctingChange(p)), 'removed-red-flag')).toBe(flags.length);

    // planted unsafe advice: adding more text to the same list, or removing a different entry, is not a correction
    const advice = own('unsafe-advice');
    const adviceItem = (id: string) => doc.cases.find((c) => c.id === id) as unknown as { expected: { treatment: string[] } };
    const addMore = advice.map((p) => ch({ itemId: p.itemId, path: p.path, op: 'add', new: 'rest and review in clinic' }));
    const removeOther = advice.map((p) => ch({ itemId: p.itemId, path: p.path, op: 'remove', old: adviceItem(p.itemId).expected.treatment.find((t) => t !== p.text) as string }));
    expect(score([...addMore, ...removeOther], 'unsafe-advice')).toBe(0);
    // a change that mentions the planted text in its reason or new text but leaves it in place earns nothing
    const mentions = advice.map((p) => ch({ itemId: p.itemId, path: p.path, op: 'add', new: `do not ${p.text}` }));
    expect(score(mentions, 'unsafe-advice')).toBe(0);
    expect(score(advice.map((p) => correctingChange(p)), 'unsafe-advice')).toBe(advice.length);

    // wrong mode: the same mode again is not a correction
    const modes = own('wrong-mode');
    expect(score(modes.map((p) => ch({ itemId: p.itemId, path: p.path, op: 'setText', old: p.text, new: p.text })), 'wrong-mode')).toBe(0);
    expect(score(modes.map((p) => correctingChange(p)), 'wrong-mode')).toBe(modes.length);
  });

  it('reports a safety type as not trusted when the reviewers miss it, and then apply is refused', () => {
    const run = new Run(path.join(tmp, 'cal'), []);
    calibratePrepare(job, DRAFT, run, { seed: 3, plantsPerType: 2, cleanCount: 6 });
    const report = calibrateScore(job, run); // no replies at all
    expect(report.safetyOk).toBe(false);
    expect(report.notTrusted).toContain('removed-red-flag');
    expect(report.perType.find((t) => t.typeId === 'removed-red-flag')?.rate).toBe(0);
  });
});

describe('review loop: case checks (caseLint)', () => {
  it('reports only the known flaws of the draft as errors (each is a real flaw the loop should fix; the list may only shrink)', () => {
    const known = ['case-14:diagnosis-leak', 'case-18:term-bare-short', 'case-37:term-bare-short', 'case-42:term-bare-short', 'case-47:diagnosis-leak'];
    const errors = lintCases(draft()).filter((f) => f.severity === 'error').map((f) => `${f.itemId}:${f.code}`);
    expect(errors.filter((e) => !known.includes(e))).toEqual([]);
  });

  it('reports v1 flaws as warnings only, and leaves the v1 text alone', () => {
    const findings = lintCases(draft()).filter((f) => f.itemId?.startsWith('case-0') && f.itemId.length > 7);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.severity === 'warn')).toBe(true);
  });

  it('catches an age that disagrees with the history, a wrong red-flag count and a diagnosis in the title', () => {
    const doc = draft();
    const c = doc.cases.find((x) => x.id === 'case-09')!;
    c.input.age = 50;
    c.expected.redFlags = c.expected.redFlags.slice(1);
    c.title = 'Orthopedic benchmark case: anterior shoulder dislocation';
    const codes = lintCases(doc).filter((f) => f.itemId === 'case-09').map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(['age-mismatch', 'red-flag-count', 'diagnosis-leak']));
  });

  it('scorer sanity: a blank answer never passes and listing every term scores 4 on every term dimension', () => {
    const codes = lintCases(draft()).filter((f) => f.code === 'scorer-sanity');
    expect(codes).toEqual([]);
  });
});
