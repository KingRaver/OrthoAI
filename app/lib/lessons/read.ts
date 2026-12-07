/**
 * What the chat reads from the lesson store: the active lessons, and nothing else. A failure here must never stop an answer,
 * so it returns an empty list and says nothing about why. (R1-41: this folder imports nothing from the patient store.)
 */
import { LessonStore, type StoredLesson } from './store';

export function loadActiveLessons(): StoredLesson[] {
  if (process.env.LESSONS_ENABLED === 'false') return [];
  let store: LessonStore | null = null;
  try {
    store = new LessonStore();
    return store.listActiveLessons();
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
