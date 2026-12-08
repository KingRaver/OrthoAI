import { checkedLesson } from './helpers/checked-lesson';
// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-55, R1-47, D18, D27): the made-up mark, the per-patient exclude switch, and forgetting.
// Real storage, real migrations, the real routes and the real lesson store (a temporary file).
// A patient is real unless marked made-up, and a real patient starts out of learning. An excluded patient's corrections are not
// read and do not count. Deleting or excluding a patient removes their part of every lesson, and a lesson that falls below its
// group size (7, or the rehearsal size only when every remaining source is made-up) is retired at once.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import type { NewLesson } from '@/app/lib/lessons/store';

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let cases: typeof import('@/app/lib/cases');
let sources: typeof import('@/app/lib/clinical/lessonSources');
let learning: import('@/app/lib/clinical/learning').ClinicalLearningManager;
let forgetting: typeof import('@/app/lib/learning/forgetting');
let LessonStoreClass: typeof import('@/app/lib/lessons/store').LessonStore;
let route: typeof import('@/app/api/cases/[id]/route');
let listRoute: typeof import('@/app/api/cases/route');
let NextRequestClass: typeof import('next/server').NextRequest;

const lesson = (over: Partial<NewLesson> = {}): NewLesson => ({
  kind: 'clinical',
  bodyArea: 'knee',
  subspecialty: 'sports medicine',
  situation: 'A young athlete with a pivoting injury and a large effusion.',
  advice: 'Check for a locked knee before assuming a simple sprain.',
  reason: 'A displaced meniscal tear can block extension and needs earlier imaging.',
  sources: ['pmid_1'],
  ...over,
});

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1';
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();
  cases = await import('@/app/lib/cases');
  sources = await import('@/app/lib/clinical/lessonSources');
  const { ClinicalLearningManager } = await import('@/app/lib/clinical/learning');
  learning = new ClinicalLearningManager();
  forgetting = await import('@/app/lib/learning/forgetting');
  LessonStoreClass = (await import('@/app/lib/lessons/store')).LessonStore;
  route = await import('@/app/api/cases/[id]/route');
  listRoute = await import('@/app/api/cases/route');
  NextRequestClass = (await import('next/server')).NextRequest;
  vi.spyOn((await import('@/app/lib/memory/rag')).RAGManager.prototype, 'deleteConversationEmbeddings').mockResolvedValue(undefined);
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
});

/** A patient with one correction, in learning, real or made-up. */
function patient(title: string, madeUp = false) {
  const created = cases.getCaseManager().createCase('test-user', { title, made_up: madeUp, exclude_from_learning: false });
  const correction = learning.addCorrection({
    caseId: created.id,
    sourceMessage: `Answer for ${title}`,
    correctedRecommendation: `Corrected advice for ${title}`,
    subspecialty: 'sports medicine',
  });
  return { id: created.id, correctionId: correction.id };
}

/** An active lesson drawn from the given patients' corrections. */
function activeLesson(store: InstanceType<typeof LessonStoreClass>, from: Array<{ correctionId: string }>, over: Partial<NewLesson> = {}) {
  const id = store.insertPendingLesson(lesson(over));
  sources.recordLessonSources(id, from.map(f => f.correctionId));
  store.setStatus(checkedLesson(store, id), 'active', 'operator', 'test');
  return id;
}

describe('REVIEW_01 R1-55: made-up mark and exclude switch', () => {
  it('a real patient is real and out of learning by default; a made-up patient is in; the switch is explicit', () => {
    const manager = cases.getCaseManager();
    const real = manager.createCase('test-user', { title: 'R1-55 real' });
    expect(real).toMatchObject({ made_up: false, exclude_from_learning: true });
    const invented = manager.createCase('test-user', { title: 'R1-55 invented', made_up: true });
    expect(invented).toMatchObject({ made_up: true, exclude_from_learning: false });
    const realIn = manager.createCase('test-user', { title: 'R1-55 real in', exclude_from_learning: false });
    expect(realIn).toMatchObject({ made_up: false, exclude_from_learning: false });
  });

  it('an excluded patient\'s correction is never read, never recorded as a source, and never counted', () => {
    const manager = cases.getCaseManager();
    const kept = patient('R1-55 kept');
    const out = manager.createCase('test-user', { title: 'R1-55 excluded' }); // real: excluded by default
    const hidden = learning.addCorrection({ caseId: out.id, sourceMessage: 'Quillfeather question', correctedRecommendation: 'Quillfeather answer' });

    const read = sources.listLearningCorrections();
    expect(read.some(c => c.correctionId === kept.correctionId)).toBe(true);
    expect(read.some(c => c.correctionId === hidden.id)).toBe(false);
    expect(JSON.stringify(read)).not.toContain('Quillfeather');

    withStore(store => {
      const id = store.insertPendingLesson(lesson());
      expect(() => sources.recordLessonSources(id, [hidden.id])).toThrow(/excluded/);
      sources.recordLessonSources(id, [kept.correctionId]);
      expect(sources.lessonSupport().find(row => row.lessonId === id)).toMatchObject({ patients: 1, allMadeUp: false });
      store.setStatus(id, 'retired', 'system', 'fixture_cleanup');
    });
  });

  it('the routes: only a real true or false changes the mark; creating with made_up works; PATCH needs booleans', async () => {
    const create = await listRoute.POST(
      new NextRequestClass('http://localhost/api/cases', { method: 'POST', body: JSON.stringify({ title: 'R1-55 via route', made_up: true }) })
    );
    const body = (await create.json()) as { case: { id: string; made_up: boolean; exclude_from_learning: boolean } };
    expect(body.case).toMatchObject({ made_up: true, exclude_from_learning: false });

    const patch = (payload: Record<string, unknown>) =>
      route.PATCH(new NextRequestClass('http://localhost/x', { method: 'PATCH', body: JSON.stringify(payload) }), {
        params: Promise.resolve({ id: body.case.id }),
      });
    expect((await patch({ exclude_from_learning: 'yes' })).status).toBe(400);
    expect((await patch({ made_up: 1 })).status).toBe(400);
    const ok = await patch({ exclude_from_learning: true });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { case: { exclude_from_learning: boolean } }).case.exclude_from_learning).toBe(true);
    expect(cases.getCaseManager().getCase('test-user', body.case.id)?.exclude_from_learning).toBe(true);
  });
});

function withStore<T>(work: (store: InstanceType<typeof LessonStoreClass>) => T): T {
  return forgetting.withLessonStore(work);
}

describe('REVIEW_01 R1-47: forgetting', () => {
  it('deleting a patient removes their part, and a lesson that falls below 7 is retired at once; others are not', async () => {
    const group = Array.from({ length: 7 }, (_, i) => patient(`R1-47 delete ${i}`));
    const bigger = Array.from({ length: 8 }, (_, i) => patient(`R1-47 big ${i}`));
    const { small, big } = withStore(store => ({ small: activeLesson(store, group), big: activeLesson(store, bigger) }));
    expect(sources.lessonSupport().find(r => r.lessonId === small)?.patients).toBe(7);

    const response = await route.DELETE(
      new NextRequestClass(`http://localhost/api/cases/${group[0].id}?confirm=true`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: group[0].id }) }
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { lessonsRetired: number }).lessonsRetired).toBe(1);

    withStore(store => {
      expect(store.getLesson(small)?.status).toBe('retired');
      expect(store.listAudit(small).at(-1)).toMatchObject({ action: 'active_to_retired', actor: 'system', reasonCode: 'group_below_minimum' });
      expect(store.getLesson(big)?.status).toBe('active'); // 8 patients, minus none
    });
    // After deletion no lesson depends on that patient.
    const db = memoryModule.getStorage().getDatabase();
    expect((db.prepare(`SELECT COUNT(*) AS n FROM lesson_sources WHERE case_id = ?`).get(group[0].id) as { n: number }).n).toBe(0);
  });

  it('turning exclusion on removes the patient\'s part and retires a lesson that falls below 7', async () => {
    const group = Array.from({ length: 7 }, (_, i) => patient(`R1-55 exclude ${i}`));
    const id = withStore(store => activeLesson(store, group));
    const patch = await route.PATCH(
      new NextRequestClass('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ exclude_from_learning: true }) }),
      { params: Promise.resolve({ id: group[3].id }) }
    );
    expect(((await patch.json()) as { lessonsRetired: number }).lessonsRetired).toBe(1);
    withStore(store => expect(store.getLesson(id)?.status).toBe('retired'));
    expect(sources.lessonSupport().find(r => r.lessonId === id)?.patients ?? 0).toBe(6);
    // The excluded patient's corrections are no longer read.
    expect(sources.listLearningCorrections().some(c => c.correctionId === group[3].correctionId)).toBe(false);
  });

  it('made-up patients: the rehearsal size applies only while every source is made-up (D27)', () => {
    const made = Array.from({ length: 3 }, (_, i) => patient(`D27 made ${i}`, true));
    const id = withStore(store => activeLesson(store, made));
    withStore(store => {
      expect(forgetting.retireLessonsBelowMinimum(store)).toEqual([]); // 3 made-up patients meet the rehearsal size 3
      expect(store.getLesson(id)?.status).toBe('active');
    });
    // One of the three is now marked real: the whole lesson is on the strict profile and falls below 7.
    const flipped = forgetting.applyLearningScope('test-user', made[0].id, { madeUp: false });
    expect(flipped?.lessonsRetired).toEqual([id]);
    withStore(store => expect(store.getLesson(id)?.status).toBe('retired'));
  });

  it('a made-up lesson with its support deleted below the rehearsal size is retired too', async () => {
    const made = Array.from({ length: 3 }, (_, i) => patient(`D27 shrink ${i}`, true));
    const id = withStore(store => activeLesson(store, made));
    await route.DELETE(new NextRequestClass(`http://localhost/api/cases/${made[0].id}?confirm=true`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: made[0].id }),
    });
    withStore(store => expect(store.getLesson(id)?.status).toBe('retired')); // 2 left, size 3
  });

  it('operator rules and benchmark-only lessons are not drawn from patients and are never retired by this', () => {
    withStore(store => {
      const ruleId = store.insertPendingLesson(lesson({ kind: 'operator-rule', origin: 'operator', sources: [] }));
      const benchmarkId = store.insertPendingLesson(lesson({ origin: 'benchmark' }));
      store.setStatus(checkedLesson(store, ruleId), 'active', 'operator', 'test');
      store.setStatus(checkedLesson(store, benchmarkId), 'active', 'operator', 'test');
      expect(forgetting.retireLessonsBelowMinimum(store)).toEqual([]);
      expect(store.getLesson(ruleId)?.status).toBe('active');
      expect(store.getLesson(benchmarkId)?.status).toBe('active');
    });
  });

  it('a lesson drawn from patients with no source rows left is retired: no support means no lesson', () => {
    withStore(store => {
      const id = store.insertPendingLesson(lesson());
      store.setStatus(checkedLesson(store, id), 'active', 'operator', 'test');
      expect(forgetting.retireLessonsBelowMinimum(store)).toContain(id);
    });
  });

  it('the store refuses an illegal change and a 51st active lesson', () => {
    withStore(store => {
      const id = store.insertPendingLesson(lesson({ origin: 'benchmark' }));
      expect(() => store.setStatus(id, 'pending', 'operator', 'x')).toThrow();
      store.setStatus(id, 'retired', 'operator', 'reject');
      expect(() => store.setStatus(checkedLesson(store, id), 'active', 'operator', 'x')).toThrow(/cannot become/);
      const active = store.listByStatus('active').length;
      for (let i = active; i < 50; i += 1) store.setStatus(checkedLesson(store, store.insertPendingLesson(lesson({ origin: 'benchmark' }))), 'active', 'operator', 'fill');
      expect(store.listByStatus('active')).toHaveLength(50);
      expect(() => store.setStatus(checkedLesson(store, store.insertPendingLesson(lesson({ origin: 'benchmark' }))), 'active', 'operator', 'one too many')).toThrow(/already 50/);
    });
  });
});
