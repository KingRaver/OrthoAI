// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDriftGuard, type DriftModel } from '@/app/lib/lessons/drift';
import { LessonStore } from '@/app/lib/lessons/store';
import type { BenchmarkCase } from '@/app/lib/lessons/testCheck';
import { checkedLesson } from './helpers/checked-lesson';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let store: LessonStore;
const cases: BenchmarkCase[] = Array.from({ length: 25 }, (_, index) => ({
  id: String(index),
  title: 'Recreated knee case',
  input: { complaint: 'Knee pain' },
  expected: {
    primaryDiagnosis: [], differential: [], workup: ['MRI'], treatment: [], redFlags: ['locked knee'], rehabRtp: [], examProtocol: [], imaging: [],
  },
}));

beforeEach(() => {
  env = enterTempApp();
  store = new LessonStore();
});

afterEach(() => {
  store.close();
  env.cleanup();
});

function stage(advice: string) {
  return checkedLesson(store, store.insertPendingLesson({
    kind: 'clinical', origin: 'benchmark', bodyArea: 'general', subspecialty: 'general orthopedics',
    situation: 'Any orthopedic question.', advice, reason: 'Test stand-in.', sources: ['ev_1'],
  }));
}

const fullAnswer: DriftModel['answer'] = async () => ({ text: 'Obtain MRI. Escalate for a locked knee.', version: 'test-v1' });

function options(second: DriftModel['answer'] = fullAnswer) {
  return {
    cases,
    redFlagFloor: null,
    eligible: () => true,
    models: [{ name: 'writer', answer: fullAnswer }, { name: 'checker', answer: second }],
  };
}

describe('D23 staged drift guard', () => {
  it('measures both models without the first candidate before testing it, then persists scores with activation', async () => {
    const id = stage('Candidate marker.');
    const answer = vi.fn<DriftModel['answer']>(async () => {
      expect(store.getLesson(id)?.status).toBe('pending');
      expect(store.listActiveLessons()).toEqual([]);
      return { text: 'MRI. Locked knee.', version: 'checker-v2' };
    });
    const output = await runDriftGuard(store, id, options(answer));
    expect(output).toMatchObject({ outcome: 'passed', scores: [{ model: 'writer', version: 'test-v1' }, { model: 'checker', version: 'checker-v2' }] });
    expect(answer.mock.calls.slice(0, cases.length).every(([, block]) => !block.includes('Candidate marker'))).toBe(true);
    expect(answer.mock.calls.slice(cases.length).every(([, block]) => block.includes('Candidate marker'))).toBe(true);
    expect(store.getLesson(id)?.status).toBe('active');
    expect(store.listDriftChecks(id)).toMatchObject([{ ...output, createdAt: expect.any(String) }]);
  });

  it('keeps the predecessor active when only the second model regresses', async () => {
    const prior = stage('Original guidance.');
    store.setStatus(prior, 'active', 'operator', 'test_seed');
    const id = stage('Harmful revision.');
    store.setReplacement(id, prior);
    const outcome = await runDriftGuard(store, id, options(async (fixture, block) => {
      expect(block.includes('Harmful revision') && block.includes('Original guidance')).toBe(false);
      return block.includes('Harmful revision')
        ? { text: 'MRI only.', version: 'test-v1' }
        : fullAnswer(fixture, block);
    }));
    expect(outcome).toMatchObject({ outcome: 'failed', reason: 'regression', scores: [{ reasons: [] }, { reasons: ['redFlagDetection_fell'] }] });
    expect(store.getLesson(id)?.status).toBe('pending');
    expect(store.getLesson(prior)?.status).toBe('active');
  });

  it('records skipped and incomplete results, and allows a retry after the model recovers', async () => {
    const id = stage('Candidate marker.');
    expect(await runDriftGuard(store, id, { ...options(), models: options().models.slice(0, 1) }))
      .toMatchObject({ outcome: 'skipped', reason: 'two_models_required' });
    expect(await runDriftGuard(store, id, options(async () => { throw new Error('model unavailable'); })))
      .toMatchObject({ outcome: 'failed', reason: 'baseline_incomplete' });
    expect(await runDriftGuard(store, id, options(async (fixture, block) =>
      block ? { text: '', version: null } : fullAnswer(fixture, block))))
      .toMatchObject({ outcome: 'failed', reason: 'candidate_incomplete' });
    expect(store.getLesson(id)?.status).toBe('pending');
    expect(await runDriftGuard(store, id, options())).toMatchObject({ outcome: 'passed' });
    expect(store.listDriftChecks(id).map(result => result.outcome)).toEqual(['skipped', 'failed', 'failed', 'passed']);
  });

  it('preserves the original anchor across individually passing small declines', async () => {
    const gradual: DriftModel['answer'] = async (fixture, block) => {
      const stage = Math.max(0, ...[...block.matchAll(/Drift step (\d+)/g)].map(match => Number(match[1])));
      return { text: Number(fixture.id) < stage ? 'Escalate for a locked knee.' : 'MRI. Locked knee.', version: 'test-v1' };
    };
    for (const step of [1, 2, 3]) {
      const id = stage(`Drift step ${step}.`);
      expect(await runDriftGuard(store, id, options(gradual))).toMatchObject({ outcome: 'passed' });
    }
    const candidate = stage('Drift step 4.');
    expect(await runDriftGuard(store, candidate, options(gradual))).toMatchObject({
      outcome: 'failed', scores: [{ reasons: [] }, { reasons: ['workupSelection_fell_from_start'] }],
    });
    expect(store.getLesson(candidate)?.status).toBe('pending');
    expect(store.listActiveLessons()).toHaveLength(3);
  });

  it('refuses to publish a benchmark when the active library changes during the run', async () => {
    const prior = stage('Original note.');
    store.setStatus(prior, 'active', 'operator', 'test_seed');
    const id = stage('Candidate marker.');
    const answer: DriftModel['answer'] = async (fixture, block) => {
      if (block.includes('Candidate marker') && store.getLesson(prior)?.status === 'active') {
        store.setStatus(prior, 'retired', 'operator', 'concurrent_undo');
      }
      return fullAnswer(fixture, block);
    };
    expect(await runDriftGuard(store, id, options(answer))).toMatchObject({ outcome: 'skipped', reason: 'library_changed' });
    expect(store.getLesson(id)?.status).toBe('pending');
    expect(store.listActiveLessons()).toEqual([]);
  });
});
