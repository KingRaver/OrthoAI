/**
 * The drift guard in action (D23, specs/PRIVATE_LEARNING.md section 8): after a lesson is approved, run the benchmark with every active
 * lesson in place and compare it with the last good result for that model. If any dimension fell by more than 0.2 since then, or by
 * more than 0.5 since the very first good result (a slow decline never trips the first rule), or red flags fell below the floor (when
 * one is set), the lesson that was just approved is undone and the previous recipe is restored; otherwise this
 * result becomes the last good one. A run that cannot complete undoes nothing and says so: it is reported, never treated as good.
 */
import { evaluateDrift, runDriftBenchmark, type DimensionScores, type TestRunDeps } from './testCheck';
import { rollBackRecipe } from './recipe';
import type { LessonStore } from './store';

export type DriftOutcome =
  | { outcome: 'first_baseline' }
  | { outcome: 'ok' }
  | { outcome: 'undone'; reasons: string[] }
  | { outcome: 'could_not_run' };

export async function runDriftGuard(
  store: LessonStore,
  lessonId: string,
  model: string,
  deps: TestRunDeps,
  redFlagFloor: number | null,
  now: Date = new Date()
): Promise<DriftOutcome> {
  let now_: DimensionScores;
  try {
    now_ = await runDriftBenchmark(store.listActiveLessons(), deps);
  } catch {
    return { outcome: 'could_not_run' };
  }
  const last = store.lastBaseline(model) as DimensionScores | null;
  if (!last) {
    store.saveBaseline(model, now_, now);
    return { outcome: 'first_baseline' };
  }
  const verdict = evaluateDrift(last, now_, redFlagFloor, 0.2, store.firstBaseline(model) as DimensionScores | null);
  if (verdict.undo) {
    const lesson = store.getLesson(lessonId);
    if (lesson?.status === 'active') store.setStatus(lessonId, 'retired', 'system', 'drift_guard', now);
    rollBackRecipe(store);
    return { outcome: 'undone', reasons: verdict.reasons };
  }
  store.saveBaseline(model, now_, now);
  return { outcome: 'ok' };
}
