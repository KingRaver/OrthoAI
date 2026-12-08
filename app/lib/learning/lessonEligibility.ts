// R1-58: the bridge owns both stores. Patient-derived lessons need live, same-owner support.
import { correctionsForLesson, lessonRecheckPending, recordLessonSources } from '@/app/lib/clinical/lessonSources';
import { minPatientsFor } from './limits';
import type { StoredLesson } from '@/app/lib/lessons/store';
import { checkApprovedGuidance } from './guidance';

export function eligibleLessonSources(lesson: StoredLesson) {
  if (lessonRecheckPending(lesson.id)) throw new Error('Lesson source recheck is pending.');
  const sources = correctionsForLesson(lesson.id);
  if (!lesson.ownerUserId || sources.length === 0 || sources.some(source => source.ownerUserId !== lesson.ownerUserId)) {
    throw new Error('Lesson ownership or source provenance is incomplete.');
  }
  if (sources.some(source => !source.madeUp)) throw new Error('Learning requires recreated cases.');
  const count = new Set(sources.map(source => source.caseId)).size;
  if (count < minPatientsFor(sources.every(source => source.madeUp))) throw new Error('Lesson source support is below the required minimum.');
  return sources;
}

export function lessonHasEligibleSources(lesson: StoredLesson): boolean {
  if (lesson.origin !== 'patients') return lesson.origin === 'benchmark' || lesson.origin === 'operator';
  try {
    eligibleLessonSources(lesson);
    return lessonHasApprovedGuidance(lesson);
  } catch { return false; }
}

export function lessonHasApprovedGuidance(lesson: StoredLesson): boolean {
  return lesson.origin !== 'patients' || checkApprovedGuidance(lesson, lesson.sources).ok;
}

export function copyReplacementSources(newId: string, old: StoredLesson): void {
  if (old.origin === 'patients') recordLessonSources(newId, eligibleLessonSources(old).map(source => source.correctionId));
}
