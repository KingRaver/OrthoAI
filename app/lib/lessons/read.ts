/**
 * What the chat reads from the lesson store: the active lessons, and nothing else. A failure here must never stop an answer,
 * so it returns an empty list and says nothing about why. (R1-41: this folder imports nothing from the patient store.)
 */
import { LessonStore, type StoredLesson } from './store';

/**
 * R1-53, D19: a lesson drawn from patients reaches only the user whose patients support it. A benchmark or operator
 * lesson (no owner) reaches everyone. A lesson whose owner is someone else is never returned.
 */
export function loadActiveLessons(userId: string, hasEligibleSources: (lesson: StoredLesson) => boolean = () => false): StoredLesson[] {
  if (process.env.LESSONS_ENABLED === 'false') return [];
  let store: LessonStore | null = null;
  try {
    store = new LessonStore();
    return store.listActiveLessons().filter(lesson => {
      try { store!.assertChecksComplete(lesson.id); } catch { return false; }
      if (lesson.origin === 'patients') return lesson.ownerUserId === userId && hasEligibleSources(lesson);
      return (lesson.origin === 'benchmark' || lesson.origin === 'operator') && (lesson.ownerUserId == null || lesson.ownerUserId === userId);
    });
  } catch {
    return [];
  } finally {
    store?.close();
  }
}

/** The active recipe's weights for choosing lessons, or the defaults. Never throws. */
export function loadLessonWeights(): Record<string, number> | undefined {
  let store: LessonStore | null = null;
  try {
    store = new LessonStore();
    return store.activeRecipe()?.weights;
  } catch {
    return undefined;
  } finally {
    store?.close();
  }
}
