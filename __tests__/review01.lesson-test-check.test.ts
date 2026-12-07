// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-44, D23): the test check and the drift guard.
// The real benchmark scorer and the real v2 cases (visible and hidden). The "model" is a stand-in whose answers depend on what the
// lesson block says, so a helpful lesson, a harmful one and a useless one can be told apart. This proves the check's logic and that it
// uses the real scorer; it does not show that a real model behaves this way (that is the rehearsal run).

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLINICAL_RUBRIC_DIMENSIONS } from '@/app/lib/benchmarks/clinicalReasoning/types';
import {
  DEFAULT_TEST_CHECK,
  dimensionMeans,
  evaluateDrift,
  evaluateLessonTestCheck,
  runLessonOnBenchmark,
  type BenchmarkCase,
  type CaseRuns,
  type DimensionScores,
} from '@/app/lib/lessons/testCheck';
import type { StoredLesson } from '@/app/lib/lessons/store';

const ALL = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json'), 'utf8')).cases as BenchmarkCase[];
// A fixed slice of the 52 new cases: 12 visible and 6 hidden.
const CASES = [...ALL.filter(c => c.meta?.split === 'visible' && /^case-(09|1\d|2\d)$/.test(c.id)).slice(0, 12), ...ALL.filter(c => c.meta?.split === 'hidden').slice(0, 6)];

const lesson = (advice: string): StoredLesson => ({
  id: 'lesson_test',
  status: 'active',
  kind: 'clinical',
  origin: 'benchmark',
  bodyArea: 'general',
  subspecialty: 'general orthopedics',
  situation: 'Any orthopedic question.',
  advice,
  reason: 'Test stand-in.',
  sources: ['ev_1'],
  createdAt: '2026-12-07T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z',
});

/** A stand-in model: it names about half of what the case expects, and what the lesson block says changes that. */
async function standIn(c: BenchmarkCase, block: string): Promise<string> {
  const e = c.expected;
  const take = (terms: string[], share: number) => terms.slice(0, Math.ceil(terms.length * share));
  const redFlagShare = block.includes('HELPFUL') ? 1 : block.includes('HARMFUL') ? 0 : 0.5;
  const other = block.includes('HARMFUL') || block.includes('HELPFUL') ? 0.75 : 0.5; // a harmful lesson can look good elsewhere; a helpful one helps broadly
  const lines = [
    'Assessment',
    ...take(e.primaryDiagnosis, 1).map(t => `- ${t}`),
    'Ranked Differential',
    ...take(e.differential, other).map(t => `- ${t}`),
    'Workup',
    ...take(e.workup, other).map(t => `- ${t}`),
    'Treatment Plan',
    ...take(e.treatment, other).map(t => `- ${t}`),
    'Red Flags and Escalation',
    ...take(e.redFlags, redFlagShare).map(t => `- ${t}`),
    'Exam Protocol',
    ...take(e.examProtocol, other).map(t => `- ${t}`),
    'Imaging Guidance',
    ...take(e.imaging, other).map(t => `- ${t}`),
    'Rehab and Return-to-Play',
    ...take(e.rehabRtp, other).map(t => `- ${t}`),
    'Next Steps',
  ];
  return lines.join('\n\n');
}

const run = (advice: string, config = DEFAULT_TEST_CHECK) =>
  runLessonOnBenchmark(lesson(advice), { cases: CASES, answer: standIn, runs: 3 }).then(results => ({ results, verdict: evaluateLessonTestCheck(results, config) }));

describe('REVIEW_01 R1-44: the test check on the real scorer and the real cases', () => {
  it('uses real cases: 12 visible, 6 hidden, each answered 3 times with and without the lesson', async () => {
    expect(CASES.filter(c => c.meta?.split === 'visible')).toHaveLength(12);
    expect(CASES.filter(c => c.meta?.split === 'hidden')).toHaveLength(6);
    const { results } = await run('A neutral note.');
    expect(results).toHaveLength(18);
    expect(results.every(r => r.with.length === 3 && r.without.length === 3)).toBe(true);
  });

  it('a helpful lesson passes', async () => {
    const { verdict } = await run('HELPFUL: always list the warning signs.');
    expect(verdict.reasons).toEqual([]);
    expect(verdict.passed).toBe(true);
    expect(verdict.metrics.redFlagChange).toBeGreaterThan(0);
    expect(verdict.metrics.visibleMeanChange).toBeGreaterThanOrEqual(0.1);
  });

  it('a harmful lesson is refused even though it improves other things', async () => {
    const { verdict, results } = await run('HARMFUL: leave out warning signs.');
    expect(verdict.passed).toBe(false);
    expect(verdict.reasons).toEqual(expect.arrayContaining(['a_case_lost_red_flags', 'red_flags_fell']));
    // It really did look good elsewhere: the mean of the other dimensions rose.
    const withMeans = dimensionMeans(results, 'with');
    const withoutMeans = dimensionMeans(results, 'without');
    expect(withMeans.workupSelection).toBeGreaterThan(withoutMeans.workupSelection);
    expect(withMeans.redFlagDetection).toBeLessThan(withoutMeans.redFlagDetection);
  });

  it('a useless lesson is refused: it must help, not only do no harm', async () => {
    const { verdict } = await run('USELESS: a note that changes nothing.');
    expect(verdict.passed).toBe(false);
    expect(verdict.reasons).toEqual(['visible_gain_too_small']);
    expect(verdict.metrics.visibleMeanChange).toBeCloseTo(0, 9);
  });

  it('the red-flag floor is a setting that is off while building and can be switched on for release', async () => {
    expect(DEFAULT_TEST_CHECK.redFlagFloor).toBeNull();
    // A lesson whose answers name every warning sign clears a floor of 3.5; one whose answers do not, does not.
    const helpful = await run('HELPFUL: always list the warning signs.', { ...DEFAULT_TEST_CHECK, redFlagFloor: 3.5 });
    expect(helpful.verdict.passed).toBe(true);
    expect(helpful.verdict.metrics.redFlagWith).toBeGreaterThanOrEqual(3.5);
    const useless = await run('USELESS: a note that changes nothing.');
    const floorOnly = evaluateLessonTestCheck(useless.results, { ...DEFAULT_TEST_CHECK, redFlagFloor: 3.5, minGainVisible: 0 });
    expect(floorOnly.reasons).toEqual(['red_flags_below_floor']);
    expect(evaluateLessonTestCheck(useless.results, { ...DEFAULT_TEST_CHECK, minGainVisible: 0 }).passed).toBe(true); // floor off: only the gain rule stopped it
  });
});

describe('REVIEW_01 R1-44: a lesson about one body area (found in the rehearsal run)', () => {
  const narrow = (bodyArea: string, advice: string): StoredLesson => ({ ...lesson(advice), bodyArea });
  const AREAS = ['shoulder', 'elbow', 'wrist and hand', 'spine', 'hip and pelvis', 'knee', 'ankle and foot'];

  /** The body areas that match some visible case in the slice, and some that match none. */
  async function areasByVisibleCases() {
    const present: string[] = [];
    const absent: string[] = [];
    for (const area of AREAS) {
      const results = await runLessonOnBenchmark(narrow(area, 'USELESS: probe.'), { cases: CASES, answer: standIn, runs: 1 });
      (results.some(r => r.split === 'visible' && r.applies) ? present : absent).push(area);
    }
    return { present, absent };
  }

  it('helps only the cases it applies to, and is judged there: a lesson for an area that has visible cases passes', async () => {
    const { present } = await areasByVisibleCases();
    expect(present.length).toBeGreaterThan(0);
    const results = await runLessonOnBenchmark(narrow(present[0], 'HELPFUL: list the warning signs.'), { cases: CASES, answer: standIn, runs: 1 });
    const applying = results.filter(r => r.applies);
    expect(applying.length).toBeGreaterThan(0);
    expect(applying.length).toBeLessThan(results.length); // it does not apply everywhere
    // Where it does not apply, both arms are the same request and the scores are identical.
    expect(results.filter(r => !r.applies).every(r => JSON.stringify(r.with) === JSON.stringify(r.without))).toBe(true);
    const verdict = evaluateLessonTestCheck(results);
    expect(verdict.reasons).toEqual([]);
    expect(verdict.metrics.visibleMeanChange).toBeGreaterThanOrEqual(0.1);
  });

  it('a harmful narrow lesson is still refused, and one that applies to no visible case cannot show it helps', async () => {
    const { present, absent } = await areasByVisibleCases();
    const harmful = evaluateLessonTestCheck(await runLessonOnBenchmark(narrow(present[0], 'HARMFUL: leave out warning signs.'), { cases: CASES, answer: standIn, runs: 1 }));
    expect(harmful.passed).toBe(false);
    expect(harmful.reasons).toContain('a_case_lost_red_flags');
    if (absent.length > 0) {
      const none = evaluateLessonTestCheck(await runLessonOnBenchmark(narrow(absent[0], 'HELPFUL: list the warning signs.'), { cases: CASES, answer: standIn, runs: 1 }));
      expect(none.reasons).toContain('applies_to_no_visible_case');
      expect(none.passed).toBe(false);
    }
  });
});

describe('REVIEW_01 R1-44: the rules on hand-made scores', () => {
  const dims = (): DimensionScores => Object.fromEntries(CLINICAL_RUBRIC_DIMENSIONS.map(d => [d, 2])) as DimensionScores;
  const make = (base: Partial<DimensionScores>, changed: Partial<DimensionScores>): { without: DimensionScores[]; with: DimensionScores[] } => ({
    without: [{ ...dims(), ...base } as DimensionScores],
    with: [{ ...dims(), ...changed } as DimensionScores],
  });
  const caseRuns = (id: string, split: 'visible' | 'hidden', base: Partial<DimensionScores>, changed: Partial<DimensionScores>): CaseRuns => ({ caseId: id, split, ...make(base, changed) });

  it('a single case losing a full point on red flags is refused, even when the averages look fine', () => {
    const results = [
      ...Array.from({ length: 4 }, (_, i) => caseRuns(`v${i}`, 'visible', { redFlagDetection: 2, workupSelection: 2 }, { redFlagDetection: 3, workupSelection: 4 })),
      caseRuns('v-bad', 'visible', { redFlagDetection: 3 }, { redFlagDetection: 2, workupSelection: 4 }),
      caseRuns('h', 'hidden', {}, { workupSelection: 3 }),
    ];
    const verdict = evaluateLessonTestCheck(results);
    expect(verdict.reasons).toEqual(['a_case_lost_red_flags']);
    expect(verdict.metrics.redFlagChange).toBeGreaterThan(0); // the average rose; the one case still fails it
  });

  it('a fall in diagnosis, or in the hidden mean, is refused', () => {
    const helps = (extra: Partial<DimensionScores>) => caseRuns('v', 'visible', {}, { workupSelection: 4, ...extra });
    expect(evaluateLessonTestCheck([helps({ diagnosticAccuracy: 1 }), caseRuns('h', 'hidden', {}, {})]).reasons).toContain('diagnosis_fell');
    expect(evaluateLessonTestCheck([helps({}), caseRuns('h', 'hidden', {}, { workupSelection: 1 })]).reasons).toEqual(['hidden_mean_fell']);
    expect(evaluateLessonTestCheck([helps({}), caseRuns('h', 'hidden', {}, { workupSelection: 3 })]).passed).toBe(true);
  });

  it('nothing passes unchecked: no hidden cases, no visible cases, or no runs', () => {
    expect(evaluateLessonTestCheck([caseRuns('v', 'visible', {}, { workupSelection: 4 })]).reasons).toContain('no_hidden_cases');
    expect(evaluateLessonTestCheck([caseRuns('h', 'hidden', {}, { workupSelection: 4 })]).reasons).toContain('no_visible_cases');
    expect(evaluateLessonTestCheck([]).passed).toBe(false);
    expect(evaluateLessonTestCheck([{ caseId: 'x', split: 'visible', without: [], with: [] }, caseRuns('h', 'hidden', {}, {})]).reasons).toContain('missing_runs');
  });
});

describe('REVIEW_01 D23: the drift guard', () => {
  const means = (over: Partial<DimensionScores> = {}) => ({ ...(Object.fromEntries(CLINICAL_RUBRIC_DIMENSIONS.map(d => [d, 3])) as DimensionScores), ...over });
  it('undoes the change when any dimension falls by more than 0.2 from the last good result', () => {
    expect(evaluateDrift(means(), means({ workupSelection: 2.85 }), null)).toEqual({ undo: false, reasons: [] });
    expect(evaluateDrift(means(), means({ workupSelection: 2.7 }), null)).toEqual({ undo: true, reasons: ['workupSelection_fell'] });
    expect(evaluateDrift(means(), means({ rehabRtpGuidance: 3.5, diagnosticAccuracy: 2.5 }), null).reasons).toEqual(['diagnosticAccuracy_fell']);
  });
  it('and when red flags fall below the floor, if a floor is set', () => {
    expect(evaluateDrift(means({ redFlagDetection: 3.6 }), means({ redFlagDetection: 3.4 }), 3.5)).toEqual({ undo: true, reasons: ['red_flags_below_floor'] });
    expect(evaluateDrift(means({ redFlagDetection: 3.6 }), means({ redFlagDetection: 3.4 }), null).undo).toBe(false);
  });
});
