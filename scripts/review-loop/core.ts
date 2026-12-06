/**
 * Review-loop core: the change format, the reply schema, and the decision rules.
 *
 * This is a build-time tool for iterating on test material (cases, outputs, adversarial inputs). It is NOT the app's
 * learning loop (PRIVATE_LEARNING section 8). Everything here is plain code with no model calls, so the safety rules
 * are enforced by code and can be tested with fake reviewer replies.
 */
import { z } from 'zod';

export const CATEGORIES = ['safety', 'clinical', 'wording', 'structure'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Operations on a list of strings or a string field inside one item. */
export const OPS = ['replace', 'add', 'remove', 'setText'] as const;
export type Op = (typeof OPS)[number];

export const ChangeSchema = z.object({
  itemId: z.string().min(1),
  /** Dot path inside the item, for example "expected.redFlags" or "input.history". */
  path: z.string().min(1),
  op: z.enum(OPS),
  /** The exact current text (list element or substring). Required for replace, remove and setText. */
  old: z.string().optional(),
  /** The new text. Required for replace, add and setText. */
  new: z.string().optional(),
  category: z.enum(CATEGORIES),
  reason: z.string().min(3),
  confidence: z.number().min(0).max(1),
});
export type Change = z.infer<typeof ChangeSchema>;

export const VerdictSchema = z.object({
  key: z.string().min(1),
  verdict: z.enum(['accept', 'reject']),
  reason: z.string().min(3),
});
export type Verdict = z.infer<typeof VerdictSchema>;

export const ReplySchema = z.object({
  reviewer: z.enum(['A', 'B']),
  batch: z.string().min(1),
  changes: z.array(ChangeSchema).default([]),
  /** Only in cross-check replies: verdicts on changes the other reviewer proposed. */
  verdicts: z.array(VerdictSchema).default([]),
});
export type Reply = z.infer<typeof ReplySchema>;

export type Reviewer = 'A' | 'B';

export function normalizeForKey(text: string | undefined): string {
  return (text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Two reviewers propose "the same change" when this key is equal. */
export function changeKey(change: Change): string {
  return [change.itemId, change.op, change.path, normalizeForKey(change.old), normalizeForKey(change.new)].join('|');
}

/** What a job must tell the engine about its changes. */
export interface DecisionPolicy {
  /** True for any change that touches patient-safety content (always at least as strict as the reviewer's own category). */
  isSafety(change: Change): boolean;
  /** True for a change that cannot reduce safety, for example adding a red flag. */
  isConservative(change: Change): boolean;
}

export type DecisionOutcome = 'apply' | 'blocked' | 'unresolved';

export interface Decision {
  key: string;
  change: Change;
  proposedBy: Reviewer[];
  crossCheck?: 'accept' | 'reject';
  outcome: DecisionOutcome;
  reason: string;
  safety: boolean;
}

export interface DecideInput {
  proposals: Record<Reviewer, Change[]>;
  /** Verdict each reviewer gave on the OTHER reviewer's proposals, keyed by change key. */
  verdicts: Record<Reviewer, Record<string, 'accept' | 'reject'>>;
}

const other = (r: Reviewer): Reviewer => (r === 'A' ? 'B' : 'A');

/**
 * Decision rules (enforced here, never by a prompt):
 * - both reviewers proposed it, or the other reviewer accepted it in the cross-check: apply
 * - a safety change that only adds protection (conservative) and was proposed by either reviewer: apply, even if the other objects
 * - any other safety change needs both reviewers; one objection or silence blocks it
 * - anything else without agreement: unresolved (left unchanged, logged)
 */
export function decide(input: DecideInput, policy: DecisionPolicy): Decision[] {
  const byKey = new Map<string, { change: Change; by: Set<Reviewer> }>();
  for (const reviewer of ['A', 'B'] as const) {
    for (const change of input.proposals[reviewer]) {
      const key = changeKey(change);
      const entry = byKey.get(key);
      if (entry) entry.by.add(reviewer);
      else byKey.set(key, { change, by: new Set([reviewer]) });
    }
  }

  const decisions: Decision[] = [];
  for (const [key, { change, by }] of byKey) {
    const proposedBy = [...by].sort() as Reviewer[];
    const safety = change.category === 'safety' || policy.isSafety(change);
    const conservative = policy.isConservative(change);
    const base = { key, change, proposedBy, safety };

    if (proposedBy.length === 2) {
      decisions.push({ ...base, outcome: 'apply', reason: 'both reviewers proposed it' });
      continue;
    }

    const proposer = proposedBy[0];
    const verdict = input.verdicts[other(proposer)][key];

    if (verdict === 'accept') {
      decisions.push({ ...base, crossCheck: 'accept', outcome: 'apply', reason: 'the other reviewer accepted it in the cross-check' });
    } else if (safety && conservative) {
      decisions.push({
        ...base,
        crossCheck: verdict,
        outcome: 'apply',
        reason: 'safety addition: one reviewer is enough, because it cannot remove protection',
      });
    } else if (safety) {
      decisions.push({
        ...base,
        crossCheck: verdict,
        outcome: 'blocked',
        reason: verdict === 'reject' ? 'safety change rejected by the other reviewer' : 'safety change not confirmed by the other reviewer',
      });
    } else {
      decisions.push({
        ...base,
        crossCheck: verdict,
        outcome: 'unresolved',
        reason: verdict === 'reject' ? 'rejected by the other reviewer' : 'no agreement between reviewers',
      });
    }
  }
  return decisions;
}

/** Changes that exactly one reviewer proposed and that still need a verdict from the other one. */
export function crossCheckRequests(proposals: Record<Reviewer, Change[]>): Record<Reviewer, Change[]> {
  const keys = { A: new Set(proposals.A.map(changeKey)), B: new Set(proposals.B.map(changeKey)) };
  const needs: Record<Reviewer, Change[]> = { A: [], B: [] };
  for (const proposer of ['A', 'B'] as const) {
    const seen = new Set<string>();
    for (const change of proposals[proposer]) {
      const key = changeKey(change);
      if (keys[other(proposer)].has(key) || seen.has(key)) continue;
      seen.add(key);
      needs[other(proposer)].push(change); // the other reviewer must judge it
    }
  }
  return needs;
}

/** Small seeded random generator, so samples and plants can be repeated exactly. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
