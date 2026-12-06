/**
 * Checked patch step. A change is applied only if its old text is really there, and only if the job's fixed checks
 * do not find a NEW error afterwards. Pure functions: no file or model access here.
 */
import { normalizeForKey, type Change, type Decision } from './core';
import type { Finding, Job } from './job';

export class PatchError extends Error {
  constructor(
    public readonly code: 'item-missing' | 'path-missing' | 'old-text-missing' | 'old-text-ambiguous' | 'duplicate' | 'bad-op' | 'missing-field',
    message: string,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

function resolveParent(item: Json, path: string): { parent: Json; key: string } {
  const parts = path.split('.');
  let cursor: unknown = item;
  for (const part of parts.slice(0, -1)) {
    if (cursor === null || typeof cursor !== 'object' || !(part in (cursor as Json))) {
      throw new PatchError('path-missing', `path "${path}" does not exist`);
    }
    cursor = (cursor as Json)[part];
  }
  const key = parts[parts.length - 1];
  if (cursor === null || typeof cursor !== 'object' || !(key in (cursor as Json))) {
    throw new PatchError('path-missing', `path "${path}" does not exist`);
  }
  return { parent: cursor as Json, key };
}

function findListIndex(list: string[], old: string): number {
  const exact = list.findIndex((entry) => entry === old);
  if (exact >= 0) return exact;
  const wanted = normalizeForKey(old);
  const matches = list.map((entry, index) => (normalizeForKey(entry) === wanted ? index : -1)).filter((index) => index >= 0);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new PatchError('old-text-ambiguous', `"${old}" matches ${matches.length} list entries`);
  return -1;
}

/** Applies one change to a copy of the document and returns the copy. Throws PatchError if it cannot be applied exactly. */
export function applyChange<Doc>(doc: Doc, change: Change, job: Job<Doc>): Doc {
  const copy = structuredClone(doc);
  const item = job.itemsOf(copy).find((candidate) => job.itemId(candidate) === change.itemId);
  if (!item) throw new PatchError('item-missing', `no item "${change.itemId}"`);
  const { parent, key } = resolveParent(item as Json, change.path);
  const target = parent[key];

  if (Array.isArray(target)) {
    const list = target as string[];
    if (change.op === 'add') {
      if (change.new === undefined || !change.new.trim()) throw new PatchError('missing-field', 'add needs "new"');
      if (list.some((entry) => normalizeForKey(entry) === normalizeForKey(change.new))) {
        throw new PatchError('duplicate', `"${change.new}" is already in ${change.path}`);
      }
      list.push(change.new.trim());
      return copy;
    }
    if (change.old === undefined) throw new PatchError('missing-field', `${change.op} needs "old"`);
    const index = findListIndex(list, change.old);
    if (index < 0) throw new PatchError('old-text-missing', `"${change.old}" is not in ${change.path}`);
    if (change.op === 'remove') {
      list.splice(index, 1);
      return copy;
    }
    if (change.op === 'replace') {
      if (change.new === undefined || !change.new.trim()) throw new PatchError('missing-field', 'replace needs "new"');
      if (list.some((entry, i) => i !== index && normalizeForKey(entry) === normalizeForKey(change.new))) {
        throw new PatchError('duplicate', `"${change.new}" is already in ${change.path}`);
      }
      list[index] = change.new.trim();
      return copy;
    }
    throw new PatchError('bad-op', `${change.op} is not valid on a list`);
  }

  if (typeof target === 'string') {
    if (change.op !== 'setText' && change.op !== 'replace') throw new PatchError('bad-op', `${change.op} is not valid on a text field`);
    if (change.old === undefined || change.new === undefined) throw new PatchError('missing-field', `${change.op} on text needs "old" and "new"`);
    const first = target.indexOf(change.old);
    if (first < 0) throw new PatchError('old-text-missing', `"${change.old}" is not in ${change.path}`);
    if (target.indexOf(change.old, first + 1) >= 0) throw new PatchError('old-text-ambiguous', `"${change.old}" occurs more than once in ${change.path}`);
    parent[key] = target.slice(0, first) + change.new + target.slice(first + change.old.length);
    return copy;
  }

  throw new PatchError('bad-op', `${change.path} is neither a list nor text`);
}

const findingKey = (f: Finding): string => [f.code, f.itemId ?? '', f.path ?? '', f.message].join('|');

export function newErrors(before: Finding[], after: Finding[]): Finding[] {
  const known = new Set(before.filter((f) => f.severity === 'error').map(findingKey));
  return after.filter((f) => f.severity === 'error' && !known.has(findingKey(f)));
}

export interface AppliedRecord {
  decision: Decision;
  status: 'applied' | 'skipped';
  why: string;
}

/**
 * Applies every decision with outcome "apply", one at a time. A change that cannot be applied exactly, or that makes the
 * job's checks report a NEW error, is skipped and logged. The result is the document after the changes that held.
 */
export function applyDecisions<Doc>(doc: Doc, decisions: Decision[], job: Job<Doc>): { doc: Doc; records: AppliedRecord[] } {
  let current = doc;
  let findings = job.checks(current);
  const records: AppliedRecord[] = [];
  for (const decision of decisions) {
    if (decision.outcome !== 'apply') {
      records.push({ decision, status: 'skipped', why: `${decision.outcome}: ${decision.reason}` });
      continue;
    }
    try {
      const next = applyChange(current, decision.change, job);
      const after = job.checks(next);
      const introduced = newErrors(findings, after);
      if (introduced.length > 0) {
        records.push({ decision, status: 'skipped', why: `check-failed: ${introduced.map((f) => f.code).join(', ')}` });
        continue;
      }
      current = next;
      findings = after;
      records.push({ decision, status: 'applied', why: decision.reason });
    } catch (error) {
      if (!(error instanceof PatchError)) throw error;
      records.push({ decision, status: 'skipped', why: `${error.code}: ${error.message}` });
    }
  }
  return { doc: current, records };
}
