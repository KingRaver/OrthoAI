import { checkedLesson } from './helpers/checked-lesson';
// @vitest-environment node
//
// REVIEW_01 Phase 5 (D23): the drift guard in action. After a lesson is approved the benchmark runs with every active lesson in
// place; if any dimension fell by more than 0.2 from the last good result the lesson is undone and the previous recipe returns.
// Real scorer, real benchmark cases, real lesson store (temporary file). The model is a stand-in that gets worse when a harmful
// lesson is in its context.

import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { runDriftGuard } from '@/app/lib/lessons/drift';
import { activateRecipe, activeOrSeedRecipe, DEFAULT_WEIGHTS } from '@/app/lib/lessons/recipe';
import { LessonStore, type NewLesson } from '@/app/lib/lessons/store';
import type { BenchmarkCase } from '@/app/lib/lessons/testCheck';

let env: Review01Env;
let store: LessonStore;
const CASES = (JSON.parse(fs.readFileSync(path.join(process.cwd(), 'app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json'), 'utf8')).cases as BenchmarkCase[]).slice(0, 10);

beforeAll(() => {
  env = enterTempApp();
});
afterAll(() => env.cleanup());
beforeEach(() => {
  store?.close();
  process.env.LESSONS_DB_PATH = `${env.dir}/drift-${Math.random().toString(36).slice(2)}.db`;
  store = new LessonStore();
});

const lesson = (advice: string): NewLesson => ({
  kind: 'clinical', origin: 'benchmark', bodyArea: 'general', subspecialty: 'general orthopedics',
  situation: 'Any orthopedic question.', advice, reason: 'Test stand-in.', sources: ['ev_1'],
});

/** A stand-in model: names half of what the case expects, none of the warning signs if a harmful lesson is in its context. */
async function standIn(c: BenchmarkCase, block: string): Promise<string> {
  const e = c.expected;
  const take = (terms: string[], share: number) => terms.slice(0, Math.ceil(terms.length * share));
  const share = block.includes('HARMFUL') ? 0 : 0.5;
  return [
    'Assessment', ...take(e.primaryDiagnosis, 1), 'Ranked Differential', ...take(e.differential, 0.5), 'Workup', ...take(e.workup, 0.5),
    'Treatment Plan', ...take(e.treatment, 0.5), 'Red Flags and Escalation', ...take(e.redFlags, share), 'Exam Protocol', ...take(e.examProtocol, 0.5),
    'Imaging Guidance', ...take(e.imaging, 0.5), 'Rehab and Return-to-Play', ...take(e.rehabRtp, 0.5), 'Next Steps',
  ].map(line => `- ${line}`).join('\n\n');
}
const deps = (answer = standIn) => ({ cases: CASES, answer, runs: 1 });
const approve = (advice: string) => {
  const id = store.insertPendingLesson(lesson(advice));
  store.setStatus(checkedLesson(store, id), 'active', 'operator', 'approved');
  return id;
};

describe('REVIEW_01 D23: the drift guard in action', () => {
  it('the first run becomes the last good result; a later run with no drop keeps the lesson and replaces the baseline', async () => {
    const a = approve('A neutral note.');
    expect(await runDriftGuard(store, a, 'm', deps(), null)).toEqual({ outcome: 'first_baseline' });
    expect(store.lastBaseline('m')).toMatchObject({ redFlagDetection: expect.any(Number) });
    const b = approve('Another neutral note.');
    expect(await runDriftGuard(store, b, 'm', deps(), null)).toEqual({ outcome: 'ok' });
    expect(store.getLesson(b)?.status).toBe('active');
  });

  it('a lesson that makes any dimension fall by more than 0.2 is undone, the recipe returns to the last good one, and the baseline stays', async () => {
    const good = approve('A neutral note.');
    await runDriftGuard(store, good, 'm', deps(), null);
    const baseline = store.lastBaseline('m');

    // Two recipes, so there is a last good one to return to.
    const seed = activeOrSeedRecipe(store);
    const next = store.insertRecipe('Newer instructions.', DEFAULT_WEIGHTS, 'loop', 'pending');
    activateRecipe(store, next);
    expect(store.activeRecipe()?.version).toBe(next);

    const bad = approve('HARMFUL: leave out the warning signs.');
    const outcome = await runDriftGuard(store, bad, 'm', deps(), null);
    expect(outcome).toMatchObject({ outcome: 'undone', reasons: expect.arrayContaining(['redFlagDetection_fell']) });
    expect(store.getLesson(bad)?.status).toBe('retired');
    expect(store.listAudit(bad).at(-1)).toMatchObject({ actor: 'system', reasonCode: 'drift_guard' });
    expect(store.getLesson(good)?.status).toBe('active'); // only the lesson just approved is undone
    expect(store.activeRecipe()?.version).toBe(seed.version);
    expect(store.lastBaseline('m')).toEqual(baseline); // the bad result never becomes the last good one
  });

  it('a red-flag floor, when one is set, also undoes the lesson', async () => {
    const first = approve('A neutral note.');
    await runDriftGuard(store, first, 'm', deps(), null);
    const second = approve('Another neutral note.');
    expect((await runDriftGuard(store, second, 'm', deps(), 4.5)).outcome).toBe('undone'); // the stand-in never reaches 4.5
    expect(store.getLesson(second)?.status).toBe('retired');
  });

  it('a run that cannot complete undoes nothing and is not recorded as good', async () => {
    const id = approve('A neutral note.');
    await runDriftGuard(store, id, 'm', deps(), null);
    const baseline = store.lastBaseline('m');
    const other = approve('HARMFUL: leave out the warning signs.');
    const down = async () => { throw new Error('model server is down'); };
    expect(await runDriftGuard(store, other, 'm', deps(down), null)).toEqual({ outcome: 'could_not_run' });
    expect(store.getLesson(other)?.status).toBe('active'); // not undone, because nothing was measured; the caller reports it
    expect(store.lastBaseline('m')).toEqual(baseline);
  });

  it('baselines are kept per model', async () => {
    const id = approve('A neutral note.');
    await runDriftGuard(store, id, 'model-a', deps(), null);
    expect(store.lastBaseline('model-b')).toBeNull();
    expect((await runDriftGuard(store, id, 'model-b', deps(), null)).outcome).toBe('first_baseline');
  });
});
