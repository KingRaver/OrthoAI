/** D23. Measure a proposed library change before any answer can use it. */
import { createHash } from 'node:crypto';
import { CLINICAL_SCORER_VERSION } from '@/app/lib/benchmarks/clinicalReasoning/scorer';
import { approveLesson, type AutonomyLevel } from './approval';
import { evaluateDrift, runDriftBenchmark, type BenchmarkCase, type DimensionScores } from './testCheck';
import { LessonStoreRefusal, type LessonStore, type StoredLesson } from './store';

export interface DriftModel {
  name: string;
  answer: (benchmarkCase: BenchmarkCase, block: string) => Promise<{ text: string; version: string | null }>;
}

interface DriftScores {
  model: string;
  version: string;
  scope: number;
  before: DimensionScores;
  after?: DimensionScores;
  reasons: string[];
}

export type DriftOutcome = {
  outcome: 'passed' | 'failed' | 'skipped';
  reason: string;
  scorer: string;
  scores: DriftScores[];
};

interface DriftOptions {
  cases: readonly BenchmarkCase[];
  models: readonly DriftModel[];
  redFlagFloor: number | null;
  eligible: (lesson: StoredLesson) => boolean;
  autoLevel?: AutonomyLevel;
  disabled?: boolean;
  now?: Date;
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function measure(
  lessons: readonly StoredLesson[],
  model: DriftModel,
  cases: readonly BenchmarkCase[],
  weights: Record<string, number> | undefined,
) {
  let version: string | null = null;
  const means = await runDriftBenchmark(lessons, {
    cases,
    answer: async (benchmarkCase, block) => {
      const result = await model.answer(benchmarkCase, block);
      if (!result.version || (version && result.version !== version)) throw new Error('Unstable model version.');
      version = result.version;
      return result.text;
    },
  }, weights);
  if (!version) throw new Error('Missing model version.');
  return { means, version };
}

export async function runDriftGuard(store: LessonStore, lessonId: string, options: DriftOptions): Promise<DriftOutcome> {
  const snapshot = () => ({
    candidate: store.getLesson(lessonId),
    active: store.listActiveLessons().filter(options.eligible),
    weights: store.activeRecipe()?.weights,
  });
  const start = snapshot();
  const candidate = start.candidate;
  if (!candidate || candidate.status !== 'pending') throw new LessonStoreRefusal('Only a pending lesson can be approved.');
  store.assertActivatable(candidate);
  const stamp = digest(start);
  const scores: DriftScores[] = [];
  const record = (outcome: DriftOutcome['outcome'], reason: string) => {
    const result = { outcome, reason, scorer: CLINICAL_SCORER_VERSION, scores };
    store.recordDriftCheck(lessonId, result, options.now ?? new Date());
    return result;
  };

  if (!options.eligible(candidate)) return record('skipped', 'source_provenance_incomplete');
  if (options.disabled) return record('skipped', 'drift_disabled');
  if (new Set(options.models.map(model => model.name)).size < 2) return record('skipped', 'two_models_required');

  // Evaluate the candidate only in the libraries it can actually change. A shared
  // lesson affects the shared library and every existing private library.
  const owner = candidate.ownerUserId ?? null;
  const owners = owner === null ? new Set(start.active.map(lesson => lesson.ownerUserId ?? null)) : new Set([owner]);
  if (owner === null) owners.add(null);
  const proposed = [...start.active.filter(lesson => lesson.id !== candidate.replacesId), { ...candidate, status: 'active' as const }];
  const suite = digest({ cases: options.cases, weights: start.weights, scorer: CLINICAL_SCORER_VERSION });
  const targets = options.models.flatMap(model => [...owners].map((scope, index) => {
    const visible = (lesson: StoredLesson) => !lesson.ownerUserId || lesson.ownerUserId === scope;
    return { model, scope, index, before: start.active.filter(visible), after: proposed.filter(visible) };
  }));

  const current = () => digest(snapshot()) === stamp && options.eligible(candidate);
  const comparisons: Array<{ key: string; result: DriftScores; anchor: DimensionScores; last: DimensionScores }> = [];
  try {
    for (const target of targets) {
      const { means, version } = await measure(target.before, target.model, options.cases, start.weights);
      const result = { model: target.model.name, version, scope: target.index, before: means, reasons: [] };
      const key = digest({ suite, model: target.model.name, version, owner: target.scope });
      scores.push(result);
      comparisons.push({ key, result, anchor: means, last: means });
    }
  } catch {
    return record('failed', 'baseline_incomplete');
  }

  const baselinesReady = store.transaction(() => {
    if (!current()) return false;
    for (const comparison of comparisons) {
      const { key, result } = comparison;
      if (!store.firstBaseline(key)) store.saveBaseline(key, result.before, options.now);
      comparison.anchor = store.firstBaseline(key) as DimensionScores;
      comparison.last = store.lastBaseline(key) as DimensionScores;
    }
    return true;
  });
  if (!baselinesReady) return record('skipped', 'library_changed');

  try {
    for (const [index, target] of targets.entries()) {
      const { result, anchor, last } = comparisons[index];
      const { means, version } = await measure(target.after, target.model, options.cases, start.weights);
      if (version !== result.version) return record('failed', 'model_version_changed');
      result.after = means;
      result.reasons = [...new Set([
        ...evaluateDrift(result.before, means, options.redFlagFloor, 0.2, anchor).reasons,
        ...evaluateDrift(last, means, options.redFlagFloor).reasons,
      ])];
    }
  } catch {
    return record('failed', 'candidate_incomplete');
  }
  if (scores.some(score => score.reasons.length > 0)) return record('failed', 'regression');

  try {
    return store.transaction(() => {
      if (!current()) return record('skipped', 'library_changed');
      const now = options.now ?? new Date();
      if (options.autoLevel === undefined) approveLesson(store, lessonId, now);
      else store.setStatus(lessonId, 'active', 'schedule', `auto_approved_level_${options.autoLevel}`, now);
      for (const { key, result } of comparisons) store.saveBaseline(key, result.after!, now);
      return record('passed', 'activated');
    });
  } catch (error) {
    if (error instanceof LessonStoreRefusal) return record('skipped', 'activation_refused');
    throw error;
  }
}
