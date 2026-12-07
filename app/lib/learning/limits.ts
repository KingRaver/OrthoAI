/**
 * Fixed limits of the private learning design (specs/PRIVATE_LEARNING.md section 0).
 * One place, so the checks that use them cannot drift apart. The loop may not change this file (section 8.1).
 */

/**
 * D11, D19: anything drawn from several patients' text needs at least this many different patients
 * of one user. Fewer than this and nothing is shared. (There is one user until Phase 8, R1-54.)
 */
export const MIN_PATIENTS_FOR_SHARED_LEARNING = 7;

/**
 * R1-41, R1-42: size limits of one lesson (specs/PRIVATE_LEARNING.md section 6). The lesson store enforces them in
 * its own tables as well as in code, so a long piece of chat text cannot be stored as a lesson.
 */
export const LESSON_LIMITS = {
  /** `situation`: when the lesson applies, in general terms. */
  situationMax: 200,
  /** `advice`: what to do or check. */
  adviceMax: 400,
  /** `reason`: why, in general terms. */
  reasonMax: 300,
  /** Published sources per lesson (`operator-rule` lessons may have none, Q36). */
  sourcesMax: 3,
  /** Active lessons at most (section 6). */
  activeMax: 50,
  /** Pending drafts at most; the oldest is dropped with a record (section 6). */
  pendingMax: 200,
  /** New drafts per scheduled run (section 6). */
  newDraftsPerRun: 5,
} as const;

/**
 * D27 (2026-12-07): two profiles. The strict profile above applies to anything drawn from a real patient. The rehearsal
 * profile lets the mechanism be tested with few patients, and it applies ONLY when every source patient is explicitly
 * marked made-up. A missing mark, or one real patient among many, gets the strict profile. The loop may not change this.
 */
export const REHEARSAL_MIN_PATIENTS_DEFAULT = 3;

/**
 * The group size to use: 7 unless every source is marked made-up. For made-up sources the requested size is used, but only if it
 * is a whole number from 1 to 7; anything else (a typo, NaN, 0, 12) falls back to 7, so a bad setting can never relax the rule.
 */
export function minPatientsFor(allSourcesMadeUp: boolean, requested?: number): number {
  if (!allSourcesMadeUp) return MIN_PATIENTS_FOR_SHARED_LEARNING;
  const size = requested ?? REHEARSAL_MIN_PATIENTS_DEFAULT;
  if (!Number.isInteger(size) || size < 1 || size > MIN_PATIENTS_FOR_SHARED_LEARNING) return MIN_PATIENTS_FOR_SHARED_LEARNING;
  return size;
}
