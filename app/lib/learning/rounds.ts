/**
 * One run of the learning loop with the real parts (R1-48): the corrections that may feed learning, the published records, the local
 * drafting model, the full privacy check, the benchmark test check, and the approval policy. `app/lib/lessons/loop.ts` holds the logic;
 * this file owns both stores and so is allowed to join them.
 */

import { loadClinicalBenchmarkFixtures } from '@/app/lib/benchmarks/clinicalReasoning';
import { listLearningCorrections, recordLessonSources } from '@/app/lib/clinical/lessonSources';
import { getDefaultModel, getSecondModel } from '@/app/lib/llm/config';
import { policyFromEnv, type AutonomyPolicy } from '@/app/lib/lessons/approval';
import { runDriftGuard, type DriftModel, type DriftOutcome } from '@/app/lib/lessons/drift';
import type { LocalDetector } from '@/app/lib/lessons/detector';
import { runRound, type PublishedRecord, type RoundResult, type TopicGroup } from '@/app/lib/lessons/loop';
import { makePrivacyCheck } from '@/app/lib/lessons/privacyStack';
import { DEFAULT_TEST_CHECK, evaluateLessonTestCheck, runLessonOnBenchmark, type BenchmarkCase, type TestCheckConfig } from '@/app/lib/lessons/testCheck';
import { wordsOf } from '@/app/lib/lessons/wordLists';
import { makeBenchmarkAnswerer, makeVersionedBenchmarkAnswerer, type BenchmarkAnswerer } from './benchmarkAnswerer';
import { makeDraftCaller, type DraftCaller } from './draftModel';
import { buildPrivacyContext, toDraftContext } from './privacyContext';
import { listApprovedGuidance } from './guidance';
import { lessonHasEligibleSources } from './lessonEligibility';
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
  /** The model for the paired test check. Default: the app's default model. */
  answerModel?: string;
}

let running = false;
const IDLE_MS = 10 * 60 * 1000;

const benchmarkCases = () => loadClinicalBenchmarkFixtures(`${process.cwd()}/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json`).cases as BenchmarkCase[];

function configuredDriftModels(): DriftModel[] {
  return [getDefaultModel(), getSecondModel()].flatMap(name => name ? [{ name, answer: makeVersionedBenchmarkAnswerer(name) }] : []);
}

function driftOptions(store: import('@/app/lib/lessons/store').LessonStore, cases: BenchmarkCase[], redFlagFloor: number | null) {
  return {
    cases,
    redFlagFloor,
    models: configuredDriftModels(),
    disabled: process.env.LESSON_DRIFT_ON_APPROVE === 'off',
    eligible: (lesson: import('@/app/lib/lessons/store').StoredLesson) => {
      try { store.assertChecksComplete(lesson.id); } catch { return false; }
      return lessonHasEligibleSources(lesson);
    },
  };
}

/** Keep the 2 to 1 mix of visible and hidden cases when using only some of them, and always at least one hidden case. */
export function selectCases(cases: readonly BenchmarkCase[], limit?: number): BenchmarkCase[] {
  if (!limit || limit >= cases.length) return [...cases];
  const visible = cases.filter(c => c.meta?.split !== 'hidden');
  const hidden = cases.filter(c => c.meta?.split === 'hidden');
  const hiddenCount = Math.max(1, Math.round(limit / 3));
  return [...visible.slice(0, Math.max(1, limit - hiddenCount)), ...hidden.slice(0, hiddenCount)];
}

/** The approved excerpts that share the most words with the group's corrections. */
function publishedFor(group: TopicGroup, records: readonly PublishedRecord[]): PublishedRecord[] {
  const wanted = new Set(group.corrections.flatMap(c => wordsOf(c.text)).filter(word => word.length > 3));
  return records
    .map(record => ({ record, hits: new Set(record.guidance.flatMap(wordsOf).filter(word => wanted.has(word))).size }))
    .filter(entry => entry.hits >= 2)
    .sort((a, b) => b.hits - a.hits)
    .map(entry => entry.record);
}

export async function runLearningRound(options: LearningRoundOptions): Promise<(RoundResult & { drift?: Array<{ lessonId: string; outcome: DriftOutcome }> }) | { ran: false; reason: 'already_running' | 'no_approved_guidance' }> {
  if (running) return { ran: false, reason: 'already_running' };
  running = true;
  try {
    const policy = options.policy ?? policyFromEnv();
    const records = listApprovedGuidance();
    if (records.length === 0) return { ran: false, reason: 'no_approved_guidance' };
    const suite = options.cases ?? benchmarkCases();
    const cases = selectCases(suite, options.caseLimit);
    const testConfig = options.testConfig ?? DEFAULT_TEST_CHECK;
    const answerModel = options.answerModel ?? getDefaultModel();
    const answer = options.answer ?? makeBenchmarkAnswerer(answerModel);
    const draft = options.draft ?? makeDraftCaller();
    return await withLessonStoreAsync(async store => {
      const drift: Array<{ lessonId: string; outcome: DriftOutcome }> = [];
      const result = await runRound(
        store,
        {
          isIdle: () => !options.scheduled || Date.now() - lastChatActivity() >= IDLE_MS,
          corrections: () => listLearningCorrections({ recreatedOnly: true }),
          publishedFor: group => publishedFor(group, records),
          draft,
          draftContext: (group, offered) =>
            toDraftContext(
              offered,
              makePrivacyCheck(buildPrivacyContext({ sources: group.corrections, detector: options.detector, rehearsalMinPatients: options.rehearsalMinPatients }))
            ),
          recordSources: (lessonId, ids) => recordLessonSources(lessonId, ids),
          testCheck: async lesson =>
            evaluateLessonTestCheck(await runLessonOnBenchmark(lesson, { cases, answer, runs: options.testRuns ?? 3 }), testConfig),
          activate: async (lessonId, autoLevel) => {
            const outcome = await runDriftGuard(store, lessonId, { ...driftOptions(store, suite, testConfig.redFlagFloor), autoLevel, now: options.now });
            drift.push({ lessonId, outcome });
            return outcome.outcome === 'passed';
          },
          rehearsalMinPatients: options.rehearsalMinPatients,
        },
        policy,
        { scheduled: options.scheduled, now: options.now }
      );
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


/** Approval waits for the full benchmark. Disabled or unavailable checks leave the lesson staged. */
export function approveAfterDrift(lessonId: string): Promise<DriftOutcome> {
  return withLessonStoreAsync(store => runDriftGuard(store, lessonId, driftOptions(store, benchmarkCases(), DEFAULT_TEST_CHECK.redFlagFloor)));
}

/** The paired with/without-lesson benchmark used for edited drafts as well as loop drafts. */
export async function testEditedLesson(lesson: import('@/app/lib/lessons/store').StoredLesson) {
  return evaluateLessonTestCheck(await runLessonOnBenchmark(lesson, { cases: benchmarkCases(), answer: makeBenchmarkAnswerer(getDefaultModel()), runs: 3 }), DEFAULT_TEST_CHECK);
}
