import { checkedLesson } from './helpers/checked-lesson';
import { approveFixtureGuidance } from './helpers/approved-guidance';
// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-45, D10, D16): approval, edit, undo, and the staged autonomy policy.
// Real lesson store (a temporary file), the real routes, the real privacy rules. Nothing here calls a model.
// An unapproved lesson never reaches the AI; a lesson that failed a check is never approved by anyone; an edit goes through every
// check again; automatic approval is logged with its level and can be undone; no request can raise an autonomy level.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import {
  approveLesson,
  editLesson,
  isHighRisk,
  levelFor,
  policyFromEnv,
  rejectLesson,
  submitForReview,
  undoLesson,
  type AutonomyPolicy,
} from '@/app/lib/lessons/approval';
import { makePrivacyCheck } from '@/app/lib/lessons/privacyStack';
import { LessonStore, type NewLesson } from '@/app/lib/lessons/store';
import { rulesPrivacyCheck, type DraftContext } from '@/app/lib/lessons/validator';

let env: Review01Env;
let store: LessonStore;
let memoryModule: typeof import('@/app/lib/memory');

const PASS = [{ name: 'format', passed: true }, { name: 'sources', passed: true }, { name: 'privacy', passed: true }, { name: 'test_check', passed: true, code: 'mean+0.2' }];
const lesson = (over: Partial<NewLesson> = {}): NewLesson => ({
  kind: 'clinical',
  origin: 'patients',
  bodyArea: 'knee',
  subspecialty: 'sports medicine',
  situation: 'A young athlete with a pivoting injury and a large effusion.',
  advice: 'Image the knee within days before assuming a simple sprain.',
  reason: 'A displaced meniscal tear can block extension.',
  sources: ['pmid_1'],
  ...over,
});
const pending = (over: Partial<NewLesson> = {}) => store.insertPendingLesson(lesson(over));
const policy = (real: 0 | 1 | 2, rehearsal: 0 | 1 | 2): AutonomyPolicy => ({ real, rehearsal });

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1';
  process.env.LESSON_DRIFT_ON_APPROVE = 'off'; // the drift run has its own tests; it must not call a model from here
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();
  store = new LessonStore();
});

afterAll(() => {
  store.close();
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
  delete process.env.LESSON_DRIFT_ON_APPROVE;
});

describe('REVIEW_01 R1-45: the policy', () => {
  it('real is 0 and rehearsal is 2 unless set, and anything unreadable means the strictest', () => {
    expect(policyFromEnv({})).toEqual({ real: 0, rehearsal: 2 });
    expect(policyFromEnv({ LESSON_AUTONOMY_LEVEL: '1', LESSON_AUTONOMY_LEVEL_REHEARSAL: '0' })).toEqual({ real: 1, rehearsal: 0 });
    expect(policyFromEnv({ LESSON_AUTONOMY_LEVEL: '2' }).real).toBe(2);
    for (const bad of ['3', '-1', 'yes', 'true', '2.5', 'two']) expect(policyFromEnv({ LESSON_AUTONOMY_LEVEL: bad }).real).toBe(0);
    expect(policyFromEnv({ LESSON_AUTONOMY_LEVEL: '' }).real).toBe(0);
  });

  it('the rehearsal level applies only to benchmark lessons or when every source is made-up', () => {
    const p = policy(0, 2);
    expect(levelFor({ origin: 'patients' }, false, p)).toBe(0);
    expect(levelFor({ origin: 'patients' }, true, p)).toBe(2);
    expect(levelFor({ origin: 'benchmark' }, false, p)).toBe(2);
  });

  it('level 1 leaves warnings and treatment choices to the operator', () => {
    for (const text of ['Watch for a red flag such as cauda equina.', 'Consider surgery early.', 'Start an anticoagulant.', 'Check for compartment syndrome.', 'Antibiotic dosing in mg per kg.']) {
      expect(isHighRisk({ situation: 'a', advice: text, reason: 'b' })).toBe(true);
    }
    expect(isHighRisk({ situation: 'A young athlete.', advice: 'Image the knee within days.', reason: 'A tear can block extension.' })).toBe(false);
  });
});

describe('REVIEW_01 R1-45: what happens to a lesson that was checked', () => {
  it('a failed check retires it, and nothing was checked counts as failed: no one approves it', () => {
    const a = pending();
    expect(submitForReview(store, a, [{ name: 'privacy', passed: true }, { name: 'test_check', passed: false, code: 'red_flag_fell' }], false, policy(2, 2))).toEqual({ outcome: 'rejected', failed: 'test_check' });
    expect(store.getLesson(a)?.status).toBe('retired');
    const b = pending();
    expect(submitForReview(store, b, [], false, policy(2, 2))).toEqual({ outcome: 'rejected', failed: 'none_ran' });
    expect(store.getLesson(b)?.status).toBe('retired');
    // The failed result is on record.
    expect(store.listChecks(a).find(c => c.checkName === 'test_check')).toMatchObject({ passed: false, detailCode: 'red_flag_fell' });
  });

  it('level 0 waits for the operator; the operator can approve, and an unapproved lesson is never active', () => {
    const id = pending();
    expect(submitForReview(store, id, PASS, false, policy(0, 0))).toEqual({ outcome: 'pending' });
    expect(store.listActiveLessons().some(l => l.id === id)).toBe(false);
    approveLesson(store, checkedLesson(store, id));
    expect(store.getLesson(id)?.status).toBe('active');
    expect(store.listAudit(id).at(-1)).toMatchObject({ action: 'pending_to_active', actor: 'operator', reasonCode: 'approved' });
  });

  it('a lesson with a failed check on record cannot be approved by the operator either', () => {
    const id = pending();
    store.recordCheck(id, 'privacy', false, 'L2_rule_date_text');
    expect(() => approveLesson(store, id)).toThrow(/failed a check/);
    expect(store.getLesson(id)?.status).toBe('pending');
  });

  it('level 1 requests activation for a low-risk lesson and leaves a high-risk one waiting', () => {
    const low = pending();
    expect(submitForReview(store, low, PASS, false, policy(1, 0))).toEqual({ outcome: 'auto_requested', level: 1 });
    expect(store.getLesson(low)?.status).toBe('pending');
    const high = pending({ advice: 'Consider surgery early for a displaced tear.' });
    expect(submitForReview(store, high, PASS, false, policy(1, 0))).toEqual({ outcome: 'pending' });
  });

  it('level 2 starts every lesson that passes; the rehearsal level works for made-up patients without touching the real one', () => {
    const real = pending();
    expect(submitForReview(store, real, PASS, false, policy(0, 2))).toEqual({ outcome: 'pending' });
    const made = pending({ advice: 'Consider surgery early for a displaced tear.' });
    expect(submitForReview(store, made, PASS, true, policy(0, 2))).toEqual({ outcome: 'auto_requested', level: 2 });
  });

  it('a full library leaves the lesson waiting, not lost', () => {
    const active = store.listByStatus('active').length;
    for (let i = active; i < 50; i += 1) store.setStatus(checkedLesson(store, pending({ origin: 'benchmark' })), 'active', 'operator', 'fill');
    const id = pending();
    expect(submitForReview(store, id, PASS, false, policy(2, 2))).toEqual({ outcome: 'pending' });
    expect(store.getLesson(id)?.status).toBe('pending');
    for (const l of store.listByStatus('active').slice(0, 10)) undoLesson(store, l.id); // make room for later tests
  });

  it('undo and reject take a lesson out of use, and the audit says who and why', () => {
    const id = pending();
    approveLesson(store, checkedLesson(store, id));
    undoLesson(store, id);
    expect(store.getLesson(id)?.status).toBe('retired');
    expect(store.listActiveLessons().some(l => l.id === id)).toBe(false);
    expect(store.listAudit(id).at(-1)).toMatchObject({ action: 'active_to_retired', actor: 'operator', reasonCode: 'undone' });
    const other = pending();
    rejectLesson(store, other);
    expect(store.listAudit(other).at(-1)).toMatchObject({ actor: 'operator', reasonCode: 'rejected' });
  });
});

describe('REVIEW_01 R1-45: an edit goes through every check again', () => {
  const context: DraftContext = { offeredSources: ['pmid_1'], sourceExists: id => id === 'pmid_1', privacyCheck: rulesPrivacyCheck };
  const editContext = { ...context, copySources: () => undefined, testCheck: async () => ({ passed: true, reasons: [] }) };
  const clean = { situation: 'A young athlete with a pivoting injury.', advice: 'Image the knee within days.', reason: 'A tear can block extension.' };

  it('a clean edit stays pending and preserves the old lesson until approval', async () => {
    const old = pending();
    const result = await editLesson(store, old, clean, editContext);
    expect(result.ok).toBe(true);
    expect(store.getLesson(old)?.status).toBe('pending');
    const created = store.getLesson((result as { id: string }).id);
    expect(created).toMatchObject({ status: 'pending', advice: clean.advice, sources: ['pmid_1'] });
  });

  it('an edit that brings in a date, a name or a long text is refused, and the old lesson is untouched', async () => {
    const old = pending();
    const withDate = await editLesson(store, old, { ...clean, advice: 'Seen on 12/03/2024 and again later.' }, context);
    expect(withDate).toMatchObject({ ok: false, layer: 'privacy' });
    const withName = await editLesson(store, old, { ...clean, advice: 'Ask Dr Quillfeather about it.' }, context);
    expect(withName).toMatchObject({ ok: false, layer: 'privacy' });
    const tooLong = await editLesson(store, old, { ...clean, advice: 'x'.repeat(401) }, context);
    expect(tooLong).toMatchObject({ ok: false, layer: 'format' });
    expect(store.getLesson(old)?.status).toBe('pending');
    expect(store.listRejects().length).toBeGreaterThanOrEqual(3);
  });

  it('an edit is checked by the whole privacy stack when one is given, not only the rules', async () => {
    const old = pending();
    const stackContext: DraftContext = {
      ...context,
      privacyCheck: makePrivacyCheck({
        origin: 'benchmark',
        names: new Set(['maria']),
        vocabulary: new Set(['image', 'the', 'knee', 'within', 'days', 'a', 'tear', 'can', 'block', 'extension', 'young', 'athlete', 'with', 'pivoting', 'injury']),
        sourceCorrections: [{ patientId: 'case-1', text: 'unrelated text' }],
        patientsWithWord: () => 0,
        excludedPatients: new Set(),
        detector: async () => [],
        maxCloseness: null,
      }),
    };
    expect(await editLesson(store, old, { ...clean, advice: 'Ask Maria about the earlier fall.' }, stackContext)).toMatchObject({ ok: false, code: 'L2_name_list' });
    expect((await editLesson(store, old, clean, { ...editContext, ...stackContext })).ok).toBe(true);
  });
});

describe('REVIEW_01 R1-45: the routes', () => {
  async function call(method: 'GET' | 'POST', body?: Record<string, unknown>) {
    const route = await import('@/app/api/lessons/route');
    const { NextRequest } = await import('next/server');
    const response =
      method === 'GET'
        ? await route.GET(new Request('http://localhost/api/lessons'))
        : await route.POST(new NextRequest('http://localhost/api/lessons', { method: 'POST', body: JSON.stringify(body) }));
    return { status: response.status, json: (await response.json()) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  it('lists pending, active and retired lessons with checks and a supporting count (never names), the policy, and flagged answers', async () => {
    const { situation, advice, reason } = lesson();
    approveFixtureGuidance('pmid_1', 'Knee documentation rehearsal', [situation, advice, reason]);
    const id = pending();
    store.recordCheck(id, 'privacy', true, null);
    const { modeAnalytics } = await import('@/app/lib/domain/modeAnalytics');
    await modeAnalytics.logInteraction({ id: 'mode_flagged_1', mode: 'clinical-consult', modelUsed: 'qwen3.5-9b', responseQuality: 0.5, responseTime: 10, tokensUsed: 5, userFeedback: 'negative' });
    await modeAnalytics.logInteraction({ id: 'mode_fine_1', mode: 'clinical-consult', modelUsed: 'qwen3.5-9b', responseQuality: 0.9, responseTime: 10, tokensUsed: 5, userFeedback: 'positive' });
    const { status, json } = await call('GET');
    expect(status).toBe(200);
    expect(json.pending.find((l: { id: string }) => l.id === id)).toMatchObject({ checks: [{ checkName: 'privacy', passed: true }], supportingPatients: 0 });
    expect(Object.keys(json)).toEqual(expect.arrayContaining(['pending', 'active', 'retired', 'flaggedAnswers', 'autonomy']));
    expect(json.flaggedAnswers.map((f: { id: string }) => f.id)).toEqual(['mode_flagged_1']); // only the "not helpful" vote
    expect(json.autonomy).toEqual({ real: 0, rehearsal: 2 });
  });

  it('records a skipped drift check without approving; undo, reject and invalid requests still work', async () => {
    const id = checkedLesson(store, pending({ origin: 'benchmark' }));
    expect(await call('POST', { action: 'approve', lessonId: id })).toMatchObject({ status: 409, json: { drift: { outcome: 'skipped', reason: 'drift_disabled' } } });
    expect(store.getLesson(id)?.status).toBe('pending');
    expect(store.listDriftChecks(id)).toMatchObject([{ outcome: 'skipped', reason: 'drift_disabled' }]);
    approveLesson(store, id);
    expect((await call('POST', { action: 'approve', lessonId: id })).status).toBe(409); // already active
    expect((await call('POST', { action: 'undo', lessonId: id })).status).toBe(200);
    expect(store.getLesson(id)?.status).toBe('retired');
    const other = pending();
    expect((await call('POST', { action: 'reject', lessonId: other })).status).toBe(200);
    expect((await call('POST', { action: 'nonsense', lessonId: other })).status).toBe(400);
    expect((await call('POST', { lessonId: other })).status).toBe(400);
    expect((await call('POST', { action: 'approve', lessonId: 'lesson_missing' })).status).toBe(409);
  });

  it('approves through the route only after both models finish', async () => {
    const id = checkedLesson(store, pending({ origin: 'benchmark' }));
    vi.stubEnv('LESSON_DRIFT_ON_APPROVE', 'on');
    vi.stubEnv('LLM_DEFAULT_MODEL', 'writer-test');
    vi.stubEnv('LLM_SECOND_MODEL', 'checker-test');
    vi.stubEnv('LLM_BASE_URL', 'http://127.0.0.1:8080/v1');
    const fetched = new Set<string>();
    vi.stubGlobal('fetch', vi.fn(async (_url: URL, init: RequestInit) => {
      expect(store.getLesson(id)?.status).toBe('pending');
      const { model } = JSON.parse(String(init.body)) as { model: string };
      fetched.add(model);
      return Response.json({ model, system_fingerprint: 'fixture-v1', choices: [{ finish_reason: 'stop', message: { content: 'Assessment. Obtain MRI.' } }] });
    }));
    try {
      expect(await call('POST', { action: 'approve', lessonId: id })).toMatchObject({ status: 200 });
      expect(fetched).toEqual(new Set(['writer-test', 'checker-test']));
      expect(store.getLesson(id)?.status).toBe('active');
      expect(store.listDriftChecks(id)).toMatchObject([{ outcome: 'passed', scores: [
        { model: 'writer-test', version: 'writer-test / fixture-v1' }, { model: 'checker-test', version: 'checker-test / fixture-v1' },
      ] }]);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('no request can set the autonomy level, and an edit through the route fails closed when the detector is not installed', async () => {
    const before = (await call('GET')).json.autonomy;
    await call('POST', { action: 'approve', lessonId: pending(), autonomy: { real: 2, rehearsal: 2 }, LESSON_AUTONOMY_LEVEL: '2' });
    expect((await call('GET')).json.autonomy).toEqual(before);
    // A real published record for the lesson to cite, so the edit gets as far as the privacy check.
    memoryModule.getStorage().getDatabase().prepare(
      `INSERT OR IGNORE INTO knowledge_evidence (id, source_key, external_id, title, abstract_text) VALUES ('ev_test1', 'pubmed', '1', 'Meniscal tears and locked knee', 'Imaging within days of a locked knee.')`
    ).run();
    const id = pending({ sources: ['ev_test1'], origin: 'benchmark' });
    const edited = await call('POST', { action: 'edit', lessonId: id, ...clean2 });
    expect(edited.status).toBe(422); // no OpenMed helper in this temporary folder: the privacy check cannot run, so nothing passes
    expect(edited.json).toMatchObject({ layer: 'privacy', code: 'L3_detector_failed_to_run' });
    expect(store.getLesson(id)?.status).toBe('pending');
  });
});
const clean2 = { situation: 'A young athlete with a pivoting injury.', advice: 'Image the knee within days.', reason: 'A tear can block extension.' };
