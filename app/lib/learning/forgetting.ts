/**
 * Forgetting (R1-47, D5) and the per-patient exclude switch (R1-55, D18). This is the one place that joins the patient store
 * (which patients support which lesson) and the lesson store (which lessons exist); neither can reach the other (R1-41).
 *
 * After a patient is deleted, excluded, or marked made-up or real, every lesson drawn from patients is checked again:
 * if its remaining support is below the group size for its profile, it is retired at once and leaves every prompt.
 * Operator rules (Q36) and lessons from made-up benchmark cases (D22) are not drawn from patients and are not touched.
 * The group size is 7 unless every remaining source is marked made-up (D27).
 */

import { getCaseManager } from '@/app/lib/cases';
import { finishLessonRecheck, lessonSupport, pendingLessonRechecks } from '@/app/lib/clinical/lessonSources';
import { minPatientsFor } from '@/app/lib/learning/limits';
import { LessonStore, type LessonStatus } from '@/app/lib/lessons/store';

/** Run `work` with the lesson store open, and close it afterwards. */
export function withLessonStore<T>(work: (store: LessonStore) => T): T {
  const store = new LessonStore();
  try {
    return work(store);
  } finally {
    store.close();
  }
}

/** Retire every pending or active lesson drawn from patients whose support fell below the group size. Returns their ids. */
export function retireLessonsBelowMinimum(store: LessonStore, rehearsalMinPatients?: number, now: Date = new Date(), only?: ReadonlySet<string>): string[] {
  const support = new Map(lessonSupport().map(row => [row.lessonId, row]));
  const retired: string[] = [];
  for (const status of ['active', 'pending'] as LessonStatus[]) {
    for (const lesson of store.listByStatus(status)) {
      if (only && !only.has(lesson.id)) continue;
      if (lesson.origin !== 'patients' || lesson.kind === 'operator-rule') continue;
      const row = support.get(lesson.id);
      const patients = row?.patients ?? 0; // no source rows left: no support
      const required = minPatientsFor(row?.allMadeUp === true, rehearsalMinPatients);
      if (patients < required) {
        store.setStatus(lesson.id, 'retired', 'system', 'group_below_minimum', now);
        retired.push(lesson.id);
      }
    }
  }
  return retired;
}

export interface LearningScopeChange {
  madeUp?: boolean;
  excluded?: boolean;
}

/**
 * Change a patient's made-up mark and/or exclude switch. Turning exclusion on removes the patient's part of every lesson and
 * retires any lesson that falls below the group size. Changing the made-up mark re-checks the group sizes too.
 * Returns the updated patient and the lessons retired, or null if there is no such patient.
 */
export function applyLearningScope(userId: string, caseId: string, change: LearningScopeChange, rehearsalMinPatients?: number) {
  const manager = getCaseManager();
  const patient = manager.getCase(userId, caseId);
  if (!patient) return null;
  const updated = manager.updateCase(userId, caseId, {
    ...(change.madeUp !== undefined ? { made_up: change.madeUp } : {}),
    ...(change.excluded !== undefined ? { exclude_from_learning: change.excluded } : {}),
  });
  if (!updated) return null;
  const retired = retryLessonRechecks(rehearsalMinPatients);
  return { patient: updated, lessonsRetired: retired };
}

/** After a patient is deleted their `lesson_sources` rows are already gone; retire the lessons that lost their support. */
export function afterPatientDeleted(rehearsalMinPatients?: number): string[] {
  return retryLessonRechecks(rehearsalMinPatients);
}

/** Check affected lessons after commit. If the lesson store is unavailable, the work stays queued. */
export function retryLessonRechecks(rehearsalMinPatients?: number): string[] {
  const pending = pendingLessonRechecks();
  if (pending.size === 0) return [];
  const retired = withLessonStore(store => retireLessonsBelowMinimum(store, rehearsalMinPatients, new Date(), pending));
  for (const id of pending) finishLessonRecheck(id);
  return retired;
}
