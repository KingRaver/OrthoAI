/**
 * One run of the learning loop with the real parts (R1-48): the corrections that may feed learning, the published records, the local
 * drafting model, the full privacy check, the benchmark test check, and the approval policy. `app/lib/lessons/loop.ts` holds the logic;
 * this file owns both stores and so is allowed to join them.
 */

import { loadClinicalBenchmarkFixtures } from '@/app/lib/benchmarks/clinicalReasoning';
import { listLearningCorrections, recordLessonSources } from '@/app/lib/clinical/lessonSources';
import { getDefaultModel } from '@/app/lib/llm/config';
import { policyFromEnv, type AutonomyPolicy } from '@/app/lib/lessons/approval';
import { runDriftGuard, type DriftOutcome } from '@/app/lib/lessons/drift';
import type { LocalDetector } from '@/app/lib/lessons/detector';
import { runRound, type LoopCorrection, type PublishedRecord, type RoundResult, type TopicGroup } from '@/app/lib/lessons/loop';
import { makePrivacyCheck } from '@/app/lib/lessons/privacyStack';
import { DEFAULT_TEST_CHECK, evaluateLessonTestCheck, runLessonOnBenchmark, type BenchmarkCase, type TestCheckConfig } from '@/app/lib/lessons/testCheck';
import { wordsOf } from '@/app/lib/lessons/wordLists';
import { makeBenchmarkAnswerer, type BenchmarkAnswerer } from './benchmarkAnswerer';
import { makeDraftCaller, type DraftCaller } from './draftModel';
import { buildPrivacyContext, publishedRecords, toDraftContext } from './privacyContext';
import { lastChatActivity } from './scheduler';

export interface LearningRoundOptions {
  scheduled: boolean;
  now?: Date;
  policy?: AutonomyPolicy;
  /** Runs per case and arm in the test check. The design says 3. */
  testRuns?: number;
  /** Use only this many benchmark cases (keeping the 2 to 1 mix of visible to hidden). Default: all 60. */
  caseLimit?: number;
  testConfig?: TestCheckConfig;
  rehearsalMinPatients?: number;
  /** Replacements for the real parts, for tests. */
  draft?: DraftCaller;
  answer?: BenchmarkAnswerer;
  detector?: LocalDetector;
  cases?: BenchmarkCase[];
  /** The model whose answers the test check and the drift guard measure. Default: the app's default model. */
  answerModel?: string;
}

let running = false;
const IDLE_MS = 10 * 60 * 1000;

/** Keep the 2 to 1 mix of visible and hidden cases when using only some of them, and always at least one hidden case. */
export function selectCases(cases: readonly BenchmarkCase[], limit?: number): BenchmarkCase[] {
  if (!limit || limit >= cases.length) return [...cases];
  const visible = cases.filter(c => c.meta?.split !== 'hidden');
  const hidden = cases.filter(c => c.meta?.split === 'hidden');
  const hiddenCount = Math.max(1, Math.round(limit / 3));
  return [...visible.slice(0, Math.max(1, limit - hiddenCount)), ...hidden.slice(0, hiddenCount)];
}

/** The 3 published records that share the most words with the group's corrections (title and abstract), or none. */
function publishedFor(group: TopicGroup, records: ReturnType<typeof publishedRecords>): PublishedRecord[] {
  const wanted = new Set(group.corrections.flatMap(c => wordsOf(c.text)).filter(word => word.length > 3));
  return records
    .map(record => ({ record, hits: new Set(wordsOf(`${record.title} ${record.abstract}`).filter(word => wanted.has(word))).size }))
    .filter(entry => entry.hits >= 2)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3)
    .map(entry => ({ id: entry.record.id, title: entry.record.title }));
}

export async function runLearningRound(options: LearningRoundOptions): Promise<(RoundResult & { drift?: Array<{ lessonId: string; outcome: DriftOutcome }> }) | { ran: false; reason: 'already_running' }> {
  if (running) return { ran: false, reason: 'already_running' };
  running = true;
  try {
    const policy = options.policy ?? policyFromEnv();
    const records = publishedRecords();
    const cases = selectCases(
      options.cases ?? (loadClinicalBenchmarkFixtures(`${process.cwd()}/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`).cases as BenchmarkCase[]),
      options.caseLimit
    );
    const answerModel = options.answerModel ?? getDefaultModel();
    const answer = options.answer ?? makeBenchmarkAnswerer(answerModel);
    const draft = options.draft ?? makeDraftCaller();
    return await withLessonStoreAsync(async store => {
      const result = await runRound(
        store,
        {
          isIdle: () => !options.scheduled || Date.now() - lastChatActivity() >= IDLE_MS,
          corrections: () => listLearningCorrections() as LoopCorrection[],
          publishedFor: group => publishedFor(group, records),
          draft,
          draftContext: (group, offered) =>
            toDraftContext(
              offered,
              makePrivacyCheck(buildPrivacyContext({ sources: group.corrections, detector: options.detector, rehearsalMinPatients: options.rehearsalMinPatients }))
            ),
          recordSources: (lessonId, ids) => recordLessonSources(lessonId, ids),
          testCheck: async lesson =>
            evaluateLessonTestCheck(await runLessonOnBenchmark(lesson, { cases, answer, runs: options.testRuns ?? 3 }), options.testConfig ?? DEFAULT_TEST_CHECK),
          rehearsalMinPatients: options.rehearsalMinPatients,
        },
        policy,
        { scheduled: options.scheduled, now: options.now }
      );
      // D23: every lesson that started on its own is followed by a drift run; a lesson that made things worse is undone.
      const drift: Array<{ lessonId: string; outcome: DriftOutcome }> = [];
      if (result.ran) {
        for (const lessonId of result.autoApprovedIds) {
          drift.push({ lessonId, outcome: await runDriftGuard(store, lessonId, answerModel, { cases, answer, runs: 1 }, (options.testConfig ?? DEFAULT_TEST_CHECK).redFlagFloor, options.now) });
        }
      }
      return result.ran ? { ...result, drift } : result;
    });
  } finally {
    running = false;
  }
}

async function withLessonStoreAsync<T>(work: (store: import('@/app/lib/lessons/store').LessonStore) => Promise<T>): Promise<T> {
  const { LessonStore } = await import('@/app/lib/lessons/store');
  const store = new LessonStore();
  try {
    return await work(store);
  } finally {
    store.close();
  }
}


/**
 * The drift run after the operator approves a lesson by hand (D23). It runs in the background so the screen is not held up, and a run
 * that cannot complete is simply not a good result: nothing is undone and nothing is recorded as good. `LESSON_DRIFT_ON_APPROVE=off`
 * switches it off.
 */
export function driftAfterApproval(lessonId: string, options: Pick<LearningRoundOptions, 'caseLimit' | 'cases' | 'answer' | 'testConfig' | 'answerModel'> = {}): Promise<DriftOutcome> | null {
  if (process.env.LESSON_DRIFT_ON_APPROVE === 'off') return null;
  const cases = selectCases(
    options.cases ?? (loadClinicalBenchmarkFixtures(`${process.cwd()}/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`).cases as BenchmarkCase[]),
    options.caseLimit
  );
  const answerModel = options.answerModel ?? getDefaultModel();
  const answer = options.answer ?? makeBenchmarkAnswerer(answerModel);
  return withLessonStoreAsync(store => runDriftGuard(store, lessonId, answerModel, { cases, answer, runs: 1 }, (options.testConfig ?? DEFAULT_TEST_CHECK).redFlagFloor)).catch(
    () => ({ outcome: 'could_not_run' }) as DriftOutcome
  );
}

/** The paired with/without-lesson benchmark used for edited drafts as well as loop drafts. */
export async function testEditedLesson(lesson: import('@/app/lib/lessons/store').StoredLesson) {
  const cases = loadClinicalBenchmarkFixtures(`${process.cwd()}/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`).cases as BenchmarkCase[];
  return evaluateLessonTestCheck(await runLessonOnBenchmark(lesson, { cases, answer: makeBenchmarkAnswerer(getDefaultModel()), runs: 3 }), DEFAULT_TEST_CHECK);
}
