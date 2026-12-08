import { checkedLesson } from './helpers/checked-lesson';
// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { LessonStore } from '@/app/lib/lessons/store';
import { approveLesson, submitForReview } from '@/app/lib/lessons/approval';
import { loadActiveLessons } from '@/app/lib/lessons/read';
import { enterTempApp } from './helpers/review01-env';
const clean = { kind: 'clinical' as const, bodyArea: 'knee', subspecialty: 'sports medicine', situation: 'A locked knee.', advice: 'Check extension.', reason: 'A tear can block extension.', sources: ['published_1'] };
let cleanup: (() => void) | undefined;
afterEach(() => cleanup?.());
describe('Phase 9 activation and containment regressions', () => {
  it('refuses manual approval without all required checks', () => {
    const env = enterTempApp(); const store = new LessonStore(); cleanup = () => { store.close(); env.cleanup(); };
    const id = store.insertPendingLesson(clean);
    expect(() => approveLesson(store, id)).toThrow(/cannot be approved/);
  });
  it('does not automatically approve a partial set of passing checks', () => {
    const env = enterTempApp(); const store = new LessonStore(); cleanup = () => { store.close(); env.cleanup(); };
    const id = store.insertPendingLesson(clean);
    expect(submitForReview(store, id, [{ name: 'privacy', passed: true }], true, { real: 2, rehearsal: 2 }).outcome).not.toBe('auto_approved');
  });
  it('never shares an ownerless patient-derived legacy lesson', () => {
    const env = enterTempApp(); const store = new LessonStore(); cleanup = () => { store.close(); env.cleanup(); };
    const id = store.insertPendingLesson(clean);
    store.setStatus(checkedLesson(store, id), 'active', 'operator', 'legacy_fixture');
    expect(loadActiveLessons('clinician-b')).toEqual([]);
  });
});

describe('Exact-version checks and replacement lifecycle', () => {
  it('refuses missing, running, failed and stale verdicts for manual and automatic approval', async () => {
    const env = enterTempApp(); const store = new LessonStore(); cleanup = () => { store.close(); env.cleanup(); };
    for (const state of ['missing', 'running', 'failed', 'stale']) {
      const id = store.insertPendingLesson({ ...clean, origin: 'benchmark' });
      for (const name of ['format', 'sources', 'privacy']) store.recordCheck(id, name, true, null);
      if (state !== 'missing') store.recordCheck(id, 'test_check', state === 'stale', state === 'running' ? 'running' : null, new Date(), state === 'stale' ? 'previous-version' : store.lessonVersion(id));
      expect(() => approveLesson(store, id)).toThrow(/cannot be approved/);
      expect(submitForReview(store, id, [{ name: 'format', passed: true }], true, { real: 2, rehearsal: 2 }).outcome).not.toBe('auto_approved');
      expect(store.getLesson(id)?.status).not.toBe('active');
    }
  });
  it('keeps the active version during a benchmark, then swaps atomically; undo removes the replacement', async () => {
    const { editLesson, undoLesson } = await import('@/app/lib/lessons/approval');
    const env = enterTempApp(); const store = new LessonStore(); cleanup = () => { store.close(); env.cleanup(); };
    const old = checkedLesson(store, store.insertPendingLesson({ ...clean, origin: 'benchmark' }));
    approveLesson(store, old);
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const edit = editLesson(store, old, { ...clean, advice: 'Check the range of extension.' }, {
      offeredSources: clean.sources, sourceExists: () => true, privacyCheck: () => ({ ok: true }),
      testCheck: async () => { entered(); await waiting; return { passed: true, reasons: [] }; },
    });
    await started;
    const replacement = store.listByStatus('pending')[0];
    expect(() => approveLesson(store, replacement.id)).toThrow(/running/);
    expect(loadActiveLessons('a').map(l => l.id)).toEqual([old]);
    release();
    expect(await edit).toMatchObject({ ok: true, id: replacement.id });
    expect(store.getLesson(old)?.status).toBe('active');
    approveLesson(store, replacement.id);
    expect(store.getLesson(old)?.status).toBe('retired');
    expect(loadActiveLessons('b').map(l => l.id)).toEqual([replacement.id]);
    undoLesson(store, replacement.id);
    expect(loadActiveLessons('a')).toEqual([]);
  });
  it('a failed or unavailable paired benchmark leaves the original usable and the replacement unapprovable', async () => {
    const { editLesson } = await import('@/app/lib/lessons/approval');
    const env = enterTempApp(); const store = new LessonStore(); cleanup = () => { store.close(); env.cleanup(); };
    const old = checkedLesson(store, store.insertPendingLesson({ ...clean, origin: 'benchmark' }));
    approveLesson(store, old);
    for (const unavailable of [false, true]) {
      expect(await editLesson(store, old, { ...clean, advice: 'Check the range of extension.' }, {
        offeredSources: clean.sources, sourceExists: () => true, privacyCheck: () => ({ ok: true }),
        testCheck: async () => { if (unavailable) throw new Error('offline'); return { passed: false, reasons: ['red_flag_fell'] }; },
      })).toMatchObject({ ok: false, layer: 'test_check' });
    }
    expect(loadActiveLessons('a').map(l => l.id)).toEqual([old]);
    for (const candidate of store.listByStatus('pending')) expect(() => approveLesson(store, candidate.id)).toThrow(/cannot be approved/);
  });
});
