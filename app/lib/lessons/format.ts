/**
 * The lesson format (R1-42, specs/PRIVATE_LEARNING.md section 6).
 *
 * One definition. Layer 1 (the model server holds the model to a JSON schema while it writes) and layer 3 (the strict
 * check afterwards) both come from `lessonDraftSchema`, so changing a field or a limit here changes both.
 * The field names are the ones tested in M22 (snake_case in the model's JSON); the stored lesson uses `NewLesson`.
 *
 * The loop may not change this file (section 8.1).
 */

import { z } from 'zod';
import { LESSON_LIMITS } from '@/app/lib/learning/limits';
import type { NewLesson } from './store';

/** One value from a fixed list. The M22 test list, kept as the app's list. */
export const LESSON_BODY_AREAS = [
  'shoulder',
  'elbow',
  'wrist and hand',
  'spine',
  'hip and pelvis',
  'knee',
  'ankle and foot',
  'general',
] as const;

/**
 * The app's subspecialties (`app/lib/knowledge/defaultSources.ts`). Written out here because lesson code may not import
 * the knowledge folder; `review01.lesson-format.test.ts` fails if the two lists ever differ.
 */
export const LESSON_SUBSPECIALTIES = [
  'general orthopedics',
  'trauma',
  'sports medicine',
  'rehab',
  'surgical planning',
] as const;

export const LESSON_KINDS = ['clinical', 'operator-rule'] as const;

/** The fields the model's JSON may have, in order. Anything else is refused. */
export const LESSON_DRAFT_FIELDS = ['body_area', 'subspecialty', 'situation', 'advice', 'reason', 'source', 'kind'] as const;

/**
 * The format of one drafted lesson. `offeredSources` are the ids of the published records the prompt offered; the model
 * may cite only those. Throws if none were offered: a draft with nothing to cite cannot be valid.
 */
export function lessonDraftSchema(offeredSources: readonly string[]) {
  const ids = [...new Set(offeredSources)];
  if (ids.length === 0) throw new Error('No published records were offered, so no lesson can be drafted.');
  return z.strictObject({
    body_area: z.enum(LESSON_BODY_AREAS),
    subspecialty: z.enum(LESSON_SUBSPECIALTIES),
    situation: z.string().min(1).max(LESSON_LIMITS.situationMax),
    advice: z.string().min(1).max(LESSON_LIMITS.adviceMax),
    reason: z.string().min(1).max(LESSON_LIMITS.reasonMax),
    source: z.array(z.enum(ids as [string, ...string[]])).min(1).max(LESSON_LIMITS.sourcesMax),
    kind: z.enum(LESSON_KINDS),
  });
}

export type LessonDraft = z.infer<ReturnType<typeof lessonDraftSchema>>;

/** Layer 1: the JSON schema to hand to the model server (`response_format`), made from the same definition. */
export function lessonJsonSchema(offeredSources: readonly string[]): Record<string, unknown> {
  return z.toJSONSchema(lessonDraftSchema(offeredSources), { target: 'draft-7' }) as Record<string, unknown>;
}

/** The stored form of a checked draft. */
export function toNewLesson(draft: LessonDraft): NewLesson {
  return {
    kind: draft.kind,
    bodyArea: draft.body_area,
    subspecialty: draft.subspecialty,
    situation: draft.situation.trim(),
    advice: draft.advice.trim(),
    reason: draft.reason.trim(),
    sources: [...draft.source],
  };
}
