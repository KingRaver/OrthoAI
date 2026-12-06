/** Audit step: the user sees every high-risk change plus a seeded random sample of the rest, then a stop rule decides. */
import { seededRandom, shuffle } from './core';
import type { Job } from './job';
import type { AppliedRecord } from './patch';

export interface AuditEntry {
  key: string;
  record: AppliedRecord;
  /** "always" = high-risk, never sampled. "sample" = drawn at random from the rest. */
  why: 'always' | 'sample';
}

export function buildAuditList<Doc>(records: AppliedRecord[], job: Job<Doc>, seed: number): AuditEntry[] {
  const applied = records.filter((r) => r.status === 'applied');
  const always = applied.filter((r) => r.decision.safety || job.highRisk(r.decision.change));
  const rest = applied.filter((r) => !always.includes(r));
  const wanted = Math.min(rest.length, Math.max(job.auditSampleMin, Math.ceil(rest.length * job.auditSampleRate)));
  const sample = shuffle(rest, seededRandom(seed)).slice(0, wanted);
  return [
    ...always.map((record) => ({ key: record.decision.key, record, why: 'always' as const })),
    ...sample.map((record) => ({ key: record.decision.key, record, why: 'sample' as const })),
  ];
}

export interface AuditVerdict {
  key: string;
  ok: boolean;
  /** The change made something less safe. One of these stops the run. */
  safetyError?: boolean;
}

export interface AuditResult {
  stop: boolean;
  reason: string;
  checked: number;
  wrong: number;
  safetyErrors: number;
}

/** Stop rule: any safety error, or 2 or more wrong changes, reverts the round and stops the run. */
export function evaluateAudit(verdicts: AuditVerdict[], maxWrong = 2): AuditResult {
  const wrong = verdicts.filter((v) => !v.ok).length;
  const safetyErrors = verdicts.filter((v) => v.safetyError).length;
  if (safetyErrors > 0) return { stop: true, reason: `${safetyErrors} safety error(s) in the audit`, checked: verdicts.length, wrong, safetyErrors };
  if (wrong >= maxWrong) return { stop: true, reason: `${wrong} wrong changes in the audit (limit ${maxWrong - 1})`, checked: verdicts.length, wrong, safetyErrors };
  return { stop: false, reason: 'audit passed', checked: verdicts.length, wrong, safetyErrors };
}

export function renderAuditMarkdown(entries: AuditEntry[]): string {
  const lines = ['# Audit list', '', 'Mark each change OK or WRONG (and SAFETY if it made something less safe). "always" rows are never sampled.', ''];
  entries.forEach((entry, index) => {
    const c = entry.record.decision.change;
    lines.push(
      `## ${index + 1}. [${entry.why}] ${c.itemId} · ${c.category} · ${c.op} ${c.path}`,
      `- old: ${c.old ?? '(none)'}`,
      `- new: ${c.new ?? '(none)'}`,
      `- reason: ${c.reason}`,
      `- proposed by: ${entry.record.decision.proposedBy.join('+')} · ${entry.record.decision.reason}`,
      `- key: \`${entry.key}\``,
      '',
    );
  });
  return lines.join('\n');
}
