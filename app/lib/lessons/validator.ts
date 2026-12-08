/**
 * Layers 3 and 4 of the lesson format (R1-42, specs/PRIVATE_LEARNING.md section 6): the strict check of a drafted lesson and
 * the one-line reject record.
 *
 * `processDraft` runs the whole path for one reply from the model: normaliser (layer 2, logged), then the strict check, then
 * either a pending lesson in the store or a reject record. If any check cannot run, the draft is rejected, never passed.
 * No error, code or log line ever carries text from the draft.
 *
 * What the strict check does, in order:
 *  1. The reply is exactly one JSON object (after the normaliser), with exactly the seven fields.
 *  2. The same schema object that held the model while it wrote (`lessonDraftSchema`) accepts it: lists, limits, sources offered.
 *  3. No field is blank, and no stray template tag is left in it.
 *  4. Every cited source exists as a published record. The caller passes the lookup in, because lesson code may not read the
 *     patient store.
 *  5. The privacy check passes (L2 pattern rules here; R1-43 adds the name list, the local detector, the source comparison
 *     and the group size). The caller passes the stack in, and it is required.
 */

import { lessonDraftSchema, toNewLesson } from './format';
import { normalizeDraftReply } from './normalizer';
import { findIdentifiers } from './privacyRules';
import type { LessonOrigin, LessonStore, NewLesson } from './store';

export type DraftLayer = 'format' | 'sources' | 'privacy';

export type PrivacyVerdict = { ok: true } | { ok: false; layer: string; code: string };

/** The text of a draft as the privacy check sees it. */
export interface PrivacyInput {
  situation: string;
  advice: string;
  reason: string;
}

export interface DraftContext {
  /** Ids of the published records the prompt offered. The model may cite only these. */
  offeredSources: readonly string[];
  /** True if a published record with this id exists (for example in `knowledge_evidence`). */
  sourceExists: (id: string) => boolean;
  /** Where the draft came from. Default `patients`, the strict reading. */
  origin?: LessonOrigin;
  /** The privacy check. Required: a draft cannot pass without it. */
  privacyCheck: (input: PrivacyInput, citations: readonly string[]) => PrivacyVerdict | Promise<PrivacyVerdict>;
}

export type DraftResult =
  | { ok: true; lesson: NewLesson; normalizerSteps: string[] }
  | { ok: false; layer: DraftLayer; code: string; normalizerSteps: string[] };

const STRAY_TAGS = /<\|?\/?(?:think|channel|turn)/i;

/** The L2 pattern rules as a privacy check. R1-43 wraps this with the other layers. */
export function rulesPrivacyCheck(input: PrivacyInput): PrivacyVerdict {
  for (const text of [input.situation, input.advice, input.reason]) {
    const hit = findIdentifiers(text)[0];
    if (hit) return { ok: false, layer: 'L2', code: `rule_${hit.type}` };
  }
  return { ok: true };
}

const cap = (code: string) => code.slice(0, 60);

/** Strict check of one reply. Does not touch the store. */
export async function validateDraft(rawReply: string, context: DraftContext): Promise<DraftResult> {
  const { text, steps } = normalizeDraftReply(rawReply);
  const fail = (layer: DraftLayer, code: string): DraftResult => ({ ok: false, layer, code: cap(code), normalizerSteps: steps });

  if (context.offeredSources.length === 0) return fail('format', 'no_sources_offered');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail('format', 'not_json');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('format', 'not_an_object');

  const result = lessonDraftSchema(context.offeredSources).safeParse(parsed);
  if (!result.success) {
    // Path and kind of the first problem only. The issue message can hold the value, so it is never used.
    const issue = result.error.issues[0];
    return fail('format', `schema_${issue.path.map(String).join('.') || 'root'}_${issue.code}`);
  }
  const draft = result.data;

  for (const field of ['situation', 'advice', 'reason'] as const) {
    if (draft[field].trim().length === 0) return fail('format', `blank_${field}`);
    if (STRAY_TAGS.test(draft[field])) return fail('format', `stray_tag_${field}`);
  }

  for (const id of draft.source) {
    let exists = false;
    try {
      exists = context.sourceExists(id);
    } catch {
      return fail('sources', 'source_lookup_failed');
    }
    if (!exists) return fail('sources', 'source_not_found');
  }

  let verdict: PrivacyVerdict;
  try {
    verdict = await context.privacyCheck({ situation: draft.situation, advice: draft.advice, reason: draft.reason }, draft.source);
  } catch {
    // The check could not run: the draft is rejected, never passed.
    return fail('privacy', 'privacy_check_failed_to_run');
  }
  if (!verdict.ok) return fail('privacy', `${verdict.layer}_${verdict.code}`);

  return { ok: true, lesson: { ...toNewLesson(draft), origin: context.origin ?? 'patients' }, normalizerSteps: steps };
}

/**
 * Check one reply and keep the outcome: a pending lesson, or a one-line reject record. Every normaliser step that fired is
 * logged either way. Returns the lesson id, or the reason it was refused.
 */
export async function processDraft(
  store: LessonStore,
  rawReply: string,
  context: DraftContext,
  now: Date = new Date()
): Promise<{ ok: true; id: string } | { ok: false; layer: DraftLayer; code: string }> {
  const result = await validateDraft(rawReply, context);
  for (const step of result.normalizerSteps) store.recordNormalizerStep(step, now);
  if (!result.ok) {
    store.recordReject(result.layer, result.code, now);
    return { ok: false, layer: result.layer, code: result.code };
  }
  try {
    const id = store.insertPendingLesson(result.lesson, now);
    for (const name of ['format', 'sources', 'privacy']) store.recordCheck(id, name, true, null, now);
    return { ok: true, id };
  } catch {
    store.recordReject('format', 'store_refused', now);
    return { ok: false, layer: 'format', code: 'store_refused' };
  }
}
