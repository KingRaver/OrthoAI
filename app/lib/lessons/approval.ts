/**
 * Approval (R1-45, D10; amended by the staged-autonomy design of 2026-12-07; specs/PRIVATE_LEARNING.md section 7.3).
 *
 * A policy decides what happens to a lesson that has passed every check:
 *   level 0  the operator approves every lesson (the default for anything drawn from a real patient)
 *   level 1  a lesson that touches no red flags, warnings or treatment choices starts on its own; the rest wait for the operator
 *   level 2  every lesson that passes starts on its own
 * Every automatic approval is logged with its level and can be undone like any other, and undo takes effect on the next question.
 * A lesson that fails a check is never approved by anyone. The policy is read from settings the learning loop cannot write, and
 * nothing in this file raises a level: the system may show evidence for a higher level, but only the operator sets it.
 * An edited lesson goes through every check again, as a new draft.
 */

import { processDraft, type DraftContext } from './validator';
import type { LessonStore, StoredLesson } from './store';
import type { TestCheckVerdict } from './testCheck';

export type AutonomyLevel = 0 | 1 | 2;

export interface AutonomyPolicy {
  /** For anything drawn from a real patient. */
  real: AutonomyLevel;
  /** For lessons whose every source is made-up, and for benchmark-only lessons (D22, D27). */
  rehearsal: AutonomyLevel;
}

const asLevel = (value: string | undefined, fallback: AutonomyLevel): AutonomyLevel => {
  if (value === undefined || value.trim() === '') return fallback;
  return value.trim() === '1' ? 1 : value.trim() === '2' ? 2 : value.trim() === '0' ? 0 : 0; // anything unreadable is the strictest
};

/** Real: 0 unless set. Rehearsal: 2 unless set. A value that is not 0, 1 or 2 means 0. */
export function policyFromEnv(env: Record<string, string | undefined> = process.env): AutonomyPolicy {
  return { real: asLevel(env.LESSON_AUTONOMY_LEVEL, 0), rehearsal: asLevel(env.LESSON_AUTONOMY_LEVEL_REHEARSAL, 2) };
}

/** Words that mark a lesson as touching warnings or treatment choices, which level 1 leaves to the operator. */
const HIGH_RISK =
  /red flag|emergen|urgent|immediately|surg|operat|anticoag|thrombo|antibiotic|\bdos(e|ing)\b|\bmg\b|contraindicat|infect|sepsis|neurovascular|compartment|fracture|dislocat|cauda|paralys|weight[- ]bearing|opioid|steroid|inject/i;

export function isHighRisk(lesson: Pick<StoredLesson, 'situation' | 'advice' | 'reason'>): boolean {
  return HIGH_RISK.test(`${lesson.situation} ${lesson.advice} ${lesson.reason}`);
}

export interface CheckResult {
  name: string;
  passed: boolean;
  code?: string | null;
  version?: string;
}

export type ReviewOutcome = { outcome: 'rejected'; failed: string } | { outcome: 'pending' } | { outcome: 'auto_approved'; level: AutonomyLevel };

/** The level that applies: the rehearsal level only when the lesson is made-up all the way through. */
export function levelFor(lesson: Pick<StoredLesson, 'origin'>, allSourcesMadeUp: boolean, policy: AutonomyPolicy): AutonomyLevel {
  return lesson.origin === 'benchmark' || allSourcesMadeUp ? policy.rehearsal : policy.real;
}

/**
 * Record the check results of a pending lesson and act on them: a failed check retires it, otherwise the policy decides
 * whether it starts now or waits for the operator. The 50-lesson ceiling still holds: a full library leaves the lesson waiting.
 */
export function submitForReview(
  store: LessonStore,
  lessonId: string,
  checks: readonly CheckResult[],
  allSourcesMadeUp: boolean,
  policy: AutonomyPolicy,
  now: Date = new Date()
): ReviewOutcome {
  const lesson = store.getLesson(lessonId);
  if (!lesson || lesson.status !== 'pending') throw new Error('Only a pending lesson can be reviewed.');
  for (const check of checks) store.recordCheck(lessonId, check.name, check.passed, check.code ?? null, now, check.version);
  const failed = checks.find(check => !check.passed);
  if (failed || checks.length === 0) {
    // No checks at all counts as failing: a lesson is never approved because nothing ran.
    store.setStatus(lessonId, 'retired', 'system', `check_failed_${failed?.name ?? 'none_ran'}`, now);
    return { outcome: 'rejected', failed: failed?.name ?? 'none_ran' };
  }
  try { store.assertChecksComplete(lessonId); } catch { return { outcome: 'pending' }; }
  const level = levelFor(lesson, allSourcesMadeUp, policy);
  const auto = level === 2 || (level === 1 && !isHighRisk(lesson));
  if (!auto) return { outcome: 'pending' };
  try {
    store.setStatus(lessonId, 'active', 'schedule', `auto_approved_level_${level}`, now);
  } catch {
    return { outcome: 'pending' }; // the library is full
  }
  return { outcome: 'auto_approved', level };
}

/** The operator approves a pending lesson. Refused if any recorded check failed. */
export function approveLesson(store: LessonStore, lessonId: string, now: Date = new Date()): void {
  store.setStatus(lessonId, 'active', 'operator', 'approved', now);
}

export function rejectLesson(store: LessonStore, lessonId: string, now: Date = new Date()): void {
  store.setStatus(lessonId, 'retired', 'operator', 'rejected', now);
}

/** Take an active lesson out of use. It leaves every prompt on the next question. */
export function undoLesson(store: LessonStore, lessonId: string, now: Date = new Date()): void {
  store.setStatus(lessonId, 'retired', 'operator', 'undone', now);
}

export interface LessonEdit {
  situation: string;
  advice: string;
  reason: string;
}

/**
 * The operator edits a lesson. The edit is a new draft: it goes through the format, the sources and the whole privacy check again.
 * The old lesson remains usable until the checked replacement is approved. A failed replacement never takes over.
 */
export async function editLesson(
  store: LessonStore,
  lessonId: string,
  edit: LessonEdit,
  context: DraftContext & {
    copySources?: (newId: string, old: StoredLesson) => void;
    testCheck?: (lesson: StoredLesson) => Promise<Pick<TestCheckVerdict, 'passed' | 'reasons'>>;
  },
  now: Date = new Date()
): Promise<{ ok: true; id: string } | { ok: false; layer: string; code: string }> {
  const old = store.getLesson(lessonId);
  if (!old || old.status === 'retired') throw new Error('Only a pending or active lesson can be edited.');
  const reply = JSON.stringify({
    body_area: old.bodyArea,
    subspecialty: old.subspecialty,
    situation: edit.situation,
    advice: edit.advice,
    reason: edit.reason,
    source: old.sources,
    kind: old.kind,
  });
  const result = await processDraft(store, reply, { ...context, origin: old.origin }, now);
  if (!result.ok) return result;
  store.setOwner(result.id, old.ownerUserId ?? null);
  store.setReplacement(result.id, old.id);
  try {
    if (old.origin === 'patients' && !context.copySources) throw new Error('Missing source copier');
    context.copySources?.(result.id, old);
  } catch {
    store.setStatus(result.id, 'retired', 'system', 'source_copy_failed', now);
    return { ok: false, layer: 'sources', code: 'source_copy_failed' };
  }
  const replacement = store.getLesson(result.id)!;
  const version = store.lessonVersion(result.id);
  store.recordCheck(result.id, 'test_check', false, 'running', now, version);
  try {
    const verdict = await context.testCheck?.(replacement);
    store.recordCheck(result.id, 'test_check', verdict?.passed === true, verdict ? verdict.reasons[0] ?? 'ok' : 'failed_to_run', new Date(), version);
    if (!verdict?.passed) return { ok: false, layer: 'test_check', code: verdict?.reasons[0] ?? 'failed_to_run' };
  } catch {
    store.recordCheck(result.id, 'test_check', false, 'failed_to_run', new Date(), version);
    return { ok: false, layer: 'test_check', code: 'failed_to_run' };
  }
  return result;
}
