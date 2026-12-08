// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { checkedLesson } from './helpers/checked-lesson';
import { approveFixtureGuidance } from './helpers/approved-guidance';
import { LessonStore } from '@/app/lib/lessons/store';
import { approveLesson, editLesson } from '@/app/lib/lessons/approval';
import { loadActiveLessons } from '@/app/lib/lessons/read';
import { copyReplacementSources, lessonHasEligibleSources } from '@/app/lib/learning/lessonEligibility';
import { correctionsForLesson, recordLessonSources } from '@/app/lib/clinical/lessonSources';
import { applyLearningScope, afterPatientDeleted } from '@/app/lib/learning/forgetting';
import { getCaseManager } from '@/app/lib/cases';
import { ClinicalLearningManager } from '@/app/lib/clinical/learning';
import * as memory from '@/app/lib/memory';
let env: Review01Env; let store: LessonStore;
const clean = { kind: 'clinical' as const, bodyArea: 'knee', subspecialty: 'sports medicine', situation: 'A locked knee.', advice: 'Check extension.', reason: 'A tear can block extension.', sources: ['published_1'] };
beforeAll(async () => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  await memory.initializeStorage(); store = new LessonStore();
  approveFixtureGuidance('published_1', 'Knee documentation rehearsal', [clean.situation, clean.advice, clean.reason]);
});
afterAll(() => { store.close(); memory.resetMemoryManagerForTests(); env.cleanup(); vi.restoreAllMocks(); });
const read = (user: string) => loadActiveLessons(user, lessonHasEligibleSources).map(l => l.id);
function supported(owner: string) {
  const learning = new ClinicalLearningManager();
  const patients = Array.from({ length: 7 }, (_, i) => {
    const patient = getCaseManager().createCase(owner, { title: `Synthetic ${i}`, made_up: true });
    const correction = learning.addCorrection({ caseId: patient.id, sourceMessage: 'Invented case.', correctedRecommendation: 'Check extension.' });
    return { patient, correction };
  });
  const id = store.insertPendingLesson(clean); store.setOwner(id, owner);
  recordLessonSources(id, patients.map(p => p.correction.id)); checkedLesson(store, id); approveLesson(store, id);
  return { id, patients };
}
it('copies owner, origin and source links; the edit is visible only to its owner; exclusion retires the replacement', async () => {
  const { id, patients } = supported('clinician-a');
  const result = await editLesson(store, id, clean, {
    offeredSources: clean.sources, sourceExists: () => true, privacyCheck: () => ({ ok: true }),
    copySources: copyReplacementSources, testCheck: async () => ({ passed: true, reasons: [] }),
  });
  expect(result.ok).toBe(true); if (!result.ok) return;
  expect(store.getLesson(result.id)).toMatchObject({ ownerUserId: 'clinician-a', origin: 'patients', status: 'pending' });
  expect(correctionsForLesson(result.id).map(s => s.correctionId).sort()).toEqual(patients.map(p => p.correction.id).sort());
  expect(read('clinician-a')).toContain(id); expect(read('clinician-a')).not.toContain(result.id);
  approveLesson(store, result.id);
  expect(read('clinician-a')).toContain(result.id); expect(read('clinician-b')).not.toContain(result.id);
  for (const { patient } of patients) applyLearningScope('clinician-a', patient.id, { excluded: true });
  expect(store.getLesson(result.id)?.status).toBe('retired'); expect(read('clinician-a')).not.toContain(result.id);
});
it('missing ownership, absent sources, mixed ownership and interrupted source copying never reach either prompt', async () => {
  const missing = checkedLesson(store, store.insertPendingLesson(clean)); approveLesson(store, missing);
  const { id } = supported('clinician-a');
  store.setOwner(id, 'clinician-b');
  expect(read('clinician-a')).not.toContain(id); expect(read('clinician-b')).not.toContain(id);
  expect(read('clinician-a')).not.toContain(missing); expect(read('clinician-b')).not.toContain(missing);
  store.setOwner(id, 'clinician-a');
  expect(await editLesson(store, id, clean, {
    offeredSources: clean.sources, sourceExists: () => true, privacyCheck: () => ({ ok: true }),
    copySources: () => { throw new Error('interrupted'); }, testCheck: async () => ({ passed: true, reasons: [] }),
  })).toMatchObject({ ok: false, code: 'source_copy_failed' });
  expect(read('clinician-a')).toContain(id);
  const retired = store.listByStatus('retired').filter(l => l.replacesId === id);
  expect(retired).toHaveLength(1); expect(read('clinician-a')).not.toContain(retired[0].id);
});
it('deleting support keeps legacy patient lessons out while explicitly shared benchmark and operator lessons remain shared', () => {
  const { id, patients } = supported('clinician-a');
  for (const { patient } of patients) memory.getStorage().getDatabase().prepare('DELETE FROM patient_cases WHERE id = ?').run(patient.id);
  afterPatientDeleted(); expect(read('clinician-a')).not.toContain(id);
  for (const origin of ['benchmark', 'operator'] as const) {
    const shared = checkedLesson(store, store.insertPendingLesson({ ...clean, origin })); approveLesson(store, shared);
    expect(read('clinician-a')).toContain(shared); expect(read('clinician-b')).toContain(shared);
  }
});
