// Fixture for tests of downstream behavior. Activation-gate tests write their own verdicts.
import type { LessonStore } from '@/app/lib/lessons/store';
export function checkedLesson(store: LessonStore, id: string): string {
  for (const name of ['format', 'sources', 'privacy', 'test_check']) store.recordCheck(id, name, true, 'fixture_pass');
  return id;
}
