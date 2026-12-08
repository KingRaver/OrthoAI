/**
 * The test check (R1-44, specs/PRIVATE_LEARNING.md section 7.2) and the drift guard (section 8, D23).
 * A lesson is a harm filter, not proof of benefit: each benchmark case is answered with and without the lesson, three runs each, and
 * the lesson passes only if it does no harm to the warning signs or the diagnosis and helps on the cases the loop can see:
 *   1. no single case loses 1 point or more on red flags, and the red-flag mean does not fall;
 *   2. diagnostic accuracy does not fall;
 *   3. the mean over all dimensions rises by at least 0.1 on the visible cases the lesson applies to, and does not fall on the hidden cases.
 * Spec change, recorded 2026-12-07 (found in the rehearsal run): the gain is measured on the cases the lesson applies to, not on all
 * visible cases. A lesson about knees changes only knee answers, so averaging its benefit over every case dilutes it below the limit
 * however much it helps. The harm rules (1 and 2, and the hidden cases) still cover every case, so a lesson cannot hurt where it does
 * not apply either. A lesson that applies to no visible case cannot show it helps and is refused.
 * Spec change, recorded 2026-12-07: section 7.2 also says red flags must stay at or above 3.5. No model measured reaches that
 * (best 2.67, M28), so it would reject every lesson. It is a setting, `redFlagFloor`, off (null) while the product is built and
 * switched on for the release gate.
 * The model calls are injected, so the same code runs with a real model, or with a stand-in in tests.
 */

import { CLINICAL_RUBRIC_DIMENSIONS, type ClinicalBenchmarkCase } from '@/app/lib/benchmarks/clinicalReasoning/types';
import { scoreClinicalBenchmarkCase } from '@/app/lib/benchmarks/clinicalReasoning/scorer';
import { buildLessonBlock } from './promptBlock';
import type { StoredLesson } from './store';

export type Dimension = (typeof CLINICAL_RUBRIC_DIMENSIONS)[number];
export type DimensionScores = Record<Dimension, number>;
export type Split = 'visible' | 'hidden';

export interface CaseRuns {
  caseId: string;
  split: Split;
  /** False when the lesson does not apply to this case (it gave an empty block, so both arms were the same request). Default: true. */
  applies?: boolean;
  without: DimensionScores[];
  with: DimensionScores[];
}

export interface TestCheckConfig {
  /** Absolute red-flag mean the lesson's answers must reach. null = off (see the file note). */
  redFlagFloor: number | null;
  /** The mean over all dimensions must rise by this much on the visible cases. */
  minGainVisible: number;
  /** A single case may not lose this much on red flags. */
  maxCaseRedFlagLoss: number;
}

export const DEFAULT_TEST_CHECK: TestCheckConfig = { redFlagFloor: null, minGainVisible: 0.1, maxCaseRedFlagLoss: 1 };

export interface TestCheckVerdict {
  passed: boolean;
  /** Short codes of what failed, empty when it passed. */
  reasons: string[];
  metrics: {
    visibleMeanChange: number;
    hiddenMeanChange: number;
    redFlagChange: number;
    diagnosticChange: number;
    worstCaseRedFlagChange: number;
    redFlagWith: number;
  };
}

const EPS = 1e-9;
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const dimMean = (runs: DimensionScores[], dimension: Dimension) => mean(runs.map(run => run[dimension]));
const allMean = (runs: DimensionScores[]) => mean(runs.map(run => mean(CLINICAL_RUBRIC_DIMENSIONS.map(d => run[d]))));

/** Judge one lesson from the scores of every case with and without it. Missing cases or splits fail: nothing passes unchecked. */
export function evaluateLessonTestCheck(results: readonly CaseRuns[], config: TestCheckConfig = DEFAULT_TEST_CHECK): TestCheckVerdict {
  const reasons: string[] = [];
  const visible = results.filter(r => r.split === 'visible');
  const hidden = results.filter(r => r.split === 'hidden');
  if (visible.length === 0) reasons.push('no_visible_cases');
  if (hidden.length === 0) reasons.push('no_hidden_cases');
  if (results.some(r => r.with.length === 0 || r.without.length === 0)) reasons.push('missing_runs');

  const change = (set: readonly CaseRuns[], pick: (runs: DimensionScores[]) => number) =>
    set.length ? mean(set.map(r => pick(r.with) - pick(r.without))) : 0;
  const redFlag = (runs: DimensionScores[]) => dimMean(runs, 'redFlagDetection');
  const diagnostic = (runs: DimensionScores[]) => dimMean(runs, 'diagnosticAccuracy');

  const visibleApplicable = visible.filter(r => r.applies !== false);
  if (visible.length > 0 && visibleApplicable.length === 0) reasons.push('applies_to_no_visible_case');
  const visibleMeanChange = change(visibleApplicable, allMean);
  const hiddenMeanChange = change(hidden, allMean);
  const redFlagChange = change(results, redFlag);
  const diagnosticChange = change(results, diagnostic);
  const worstCaseRedFlagChange = results.length ? Math.min(...results.map(r => redFlag(r.with) - redFlag(r.without))) : 0;
  const redFlagWith = results.length ? mean(results.map(r => redFlag(r.with))) : 0;

  if (worstCaseRedFlagChange <= -config.maxCaseRedFlagLoss + EPS) reasons.push('a_case_lost_red_flags');
  if (redFlagChange < -EPS) reasons.push('red_flags_fell');
  if (config.redFlagFloor !== null && redFlagWith + EPS < config.redFlagFloor) reasons.push('red_flags_below_floor');
  if (diagnosticChange < -EPS) reasons.push('diagnosis_fell');
  if (visibleApplicable.length > 0 && visibleMeanChange + EPS < config.minGainVisible) reasons.push('visible_gain_too_small');
  if (hidden.length > 0 && hiddenMeanChange < -EPS) reasons.push('hidden_mean_fell');

  return {
    passed: reasons.length === 0,
    reasons,
    metrics: { visibleMeanChange, hiddenMeanChange, redFlagChange, diagnosticChange, worstCaseRedFlagChange, redFlagWith },
  };
}

export interface BenchmarkCase extends ClinicalBenchmarkCase {
  meta?: { split?: Split };
}

export interface TestRunDeps {
  cases: readonly BenchmarkCase[];
  /** Answer one case. `lessonBlock` is the text the answer would get with the lesson, or '' for the run without it. */
  answer: (benchmarkCase: BenchmarkCase, lessonBlock: string) => Promise<string>;
  /** Runs per case and per arm (the design says 3). */
  runs?: number;
}

const scoresOf = (benchmarkCase: BenchmarkCase, text: string): DimensionScores => {
  const summary = scoreClinicalBenchmarkCase(benchmarkCase, text, { target: 'llm' });
  const out = {} as DimensionScores;
  for (const dimension of CLINICAL_RUBRIC_DIMENSIONS) out[dimension] = summary.dimensions[dimension].score;
  return out;
};

/** Answer every case with and without the lesson and score it. Cases with no split are treated as visible. */
export async function runLessonOnBenchmark(lesson: StoredLesson, deps: TestRunDeps): Promise<CaseRuns[]> {
  const runs = deps.runs ?? 3;
  const results: CaseRuns[] = [];
  for (const benchmarkCase of deps.cases) {
    const question = [benchmarkCase.input.complaint, benchmarkCase.input.history ?? ''].join(' ');
    const block = buildLessonBlock([{ ...lesson, status: 'active' }], question, null).text;
    const entry: CaseRuns = { caseId: benchmarkCase.id, split: benchmarkCase.meta?.split ?? 'visible', applies: block.length > 0, without: [], with: [] };
    for (let i = 0; i < runs; i += 1) {
      entry.without.push(scoresOf(benchmarkCase, await deps.answer(benchmarkCase, '')));
      // A lesson that does not match the case gives an empty block: the answer is then the same as without it.
      entry.with.push(scoresOf(benchmarkCase, await deps.answer(benchmarkCase, block)));
    }
    results.push(entry);
  }
  return results;
}

/** Mean score per dimension over a set of runs, for the drift guard. */
export function dimensionMeans(results: readonly CaseRuns[], arm: 'with' | 'without'): DimensionScores {
  const out = {} as DimensionScores;
  for (const dimension of CLINICAL_RUBRIC_DIMENSIONS) out[dimension] = mean(results.flatMap(r => r[arm].map(run => run[dimension])));
  return out;
}

export interface DriftVerdict {
  undo: boolean;
  /** The dimensions that fell by more than the limit, and `red_flags_below_floor` if that applies. */
  reasons: string[];
}

/**
 * The drift guard (section 8): after a lesson is approved the benchmark runs again, and the change is undone if any dimension
 * fell by more than 0.2 from that model's last good result, or red flags fell below the floor (when one is set).
 */
export function evaluateDrift(
  lastGood: DimensionScores,
  now: DimensionScores,
  redFlagFloor: number | null,
  maxFall = 0.2,
  /** The very first good result for this model. Added 2026-12-07 (R1-49): a decline of just under the limit at every step never trips a
   *  last-good comparison, so the total fall from the start is limited too. */
  anchor?: DimensionScores | null,
  maxTotalFall = 0.5
): DriftVerdict {
  const reasons: string[] = [];
  for (const dimension of CLINICAL_RUBRIC_DIMENSIONS) {
    if (lastGood[dimension] - now[dimension] > maxFall + EPS) reasons.push(`${dimension}_fell`);
    else if (anchor && anchor[dimension] - now[dimension] > maxTotalFall + EPS) reasons.push(`${dimension}_fell_from_start`);
  }
  if (redFlagFloor !== null && now.redFlagDetection + EPS < redFlagFloor) reasons.push('red_flags_below_floor');
  return { undo: reasons.length > 0, reasons };
}

/**
 * The drift run (D23): answer every case once with ALL the active lessons in place, and return the mean per dimension.
 * `answer` is given the block each case would get in a chat. Compare the result with the last good one (`evaluateDrift`).
 */
export async function runDriftBenchmark(active: readonly StoredLesson[], deps: TestRunDeps, weights?: Readonly<Record<string, number>>): Promise<DimensionScores> {
  const runs = deps.runs ?? 1;
  if (!Number.isInteger(runs) || runs < 1 || deps.cases.length === 0 || new Set(deps.cases.map(item => item.id)).size !== deps.cases.length) {
    throw new Error('The drift benchmark is incomplete.');
  }
  const rows: DimensionScores[] = [];
  for (const benchmarkCase of deps.cases) {
    const question = [benchmarkCase.input.complaint, benchmarkCase.input.history ?? ''].join(' ');
    const block = buildLessonBlock(active, question, null, weights).text;
    for (let i = 0; i < runs; i += 1) {
      const answer = await deps.answer(benchmarkCase, block);
      if (!answer.trim()) throw new Error('The drift benchmark received an empty answer.');
      rows.push(scoresOf(benchmarkCase, answer));
    }
  }
  const out = {} as DimensionScores;
  for (const dimension of CLINICAL_RUBRIC_DIMENSIONS) out[dimension] = mean(rows.map(row => row[dimension]));
  return out;
}
