// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import fixtures from '@/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json';
import { CLINICAL_SCORER_VERSION } from '@/app/lib/benchmarks/clinicalReasoning/scorer';
import type { DriftOutcome } from '@/app/lib/lessons/drift';
import { loadActiveLessons } from '@/app/lib/lessons/read';
import { LessonStore } from '@/app/lib/lessons/store';
import { enableRealAuth, makeAccount, request } from './helpers/auth';
import { checkedLesson } from './helpers/checked-lesson';
import { enterTempApp } from './helpers/review01-env';

enableRealAuth();

const writer = 'writer-rehearsal';
const checker = 'checker-rehearsal';
const caseIndex = new Map(fixtures.cases.map((fixture, index) => [fixture.id, index]));
const caseCount = fixtures.cases.length;
const REJECTED_REVISION = caseCount;

it('recreates and records two-model drift through the real approval route', async () => {
  const env = enterTempApp('orthoai-drift-rehearsal-');
  vi.stubEnv('LESSONS_DB_PATH', `${env.dir}/.data/lessons.db`);
  vi.stubEnv('ORTHOAI_REQUIRE_ENCRYPTED_DATA', 'false');
  vi.stubEnv('LESSONS_ENABLED', 'true');
  vi.stubEnv('LESSON_DRIFT_ON_APPROVE', 'on');
  vi.stubEnv('CHROMA_PORT', '1');
  vi.stubEnv('LLM_API_KEY', 'synthetic-rehearsal');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  const store = new LessonStore();
  const calls: Array<{ model: string; step: number | null; active: string[]; caseId: string }> = [];
  let checkerAvailable = true;
  let truncateRevision = false;

  // Separate endpoints exercise the real model URL resolver, HTTP client and response validation.
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const expectedModel = req.url === '/writer/v1/chat/completions' ? writer : req.url === '/checker/v1/chat/completions' ? checker : null;
      const { model, messages } = JSON.parse(Buffer.concat(chunks).toString()) as {
        model: string;
        messages: Array<{ role: string; content: string }>;
      };
      const caseId = /Case ID: (\S+)/.exec(messages.at(-1)?.content ?? '')?.[1];
      const index = caseId === undefined ? undefined : caseIndex.get(caseId);
      if (req.method !== 'POST' || model !== expectedModel || index === undefined || !caseId) {
        res.writeHead(400).end();
        return;
      }

      const marker = /Rehearsal step (\d+)/.exec(messages.map(message => message.content).join('\n'));
      const step = marker ? Number(marker[1]) : null;
      const isChecker = model === checker;
      calls.push({ model, step, caseId, active: store.listActiveLessons().map(lesson => lesson.id) });
      if (isChecker && !checkerAvailable) {
        res.writeHead(503).end();
        return;
      }

      const dropRedFlags = isChecker && step !== null && index < step * 2;
      const content = dropRedFlags
        ? 'Synthetic control response.'
        : fixtures.cases[index].expected.redFlags.map(term => `Escalate for ${term}.`).join('\n');
      const finishReason = isChecker && step === REJECTED_REVISION && truncateRevision ? 'length' : 'stop';
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        model,
        system_fingerprint: `${model}-v1`,
        choices: [{ finish_reason: finishReason, message: { content } }],
      }));
    });
  });
  const memory = await import('@/app/lib/memory');
  try {
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.stubEnv('LLM_DEFAULT_MODEL', writer);
    vi.stubEnv('LLM_BASE_URL_WRITER_REHEARSAL', `${base}/writer/v1`);
    vi.stubEnv('LLM_BASE_URL_CHECKER_REHEARSAL', `${base}/checker/v1`);
    await memory.initializeStorage();
    const operator = makeAccount('drift-operator', 'operator');
    const { GET, POST } = await import('@/app/api/lessons/route');
    const visibleLessons = () => loadActiveLessons(operator.user.id).map(lesson => lesson.id);
    const approve = async (lessonId: string) => {
      const start = calls.length;
      const before = visibleLessons();
      const response = await POST(request('/api/lessons', {
        method: 'POST', cookie: operator.cookie, body: { action: 'approve', lessonId },
      }));
      expect(calls.slice(start).every(call => call.active.join(',') === before.join(','))).toBe(true);
      return response;
    };
    const stage = (step: number, replaces?: string) => {
      const id = checkedLesson(store, store.insertPendingLesson({
        origin: 'benchmark', kind: 'clinical', bodyArea: 'general', subspecialty: 'general orthopedics',
        situation: 'Synthetic benchmark rehearsal.', advice: `Rehearsal step ${step}.`,
        reason: 'Deterministic check of the activation gate.', sources: ['synthetic-reference'],
      }));
      if (replaces) store.setReplacement(id, replaces);
      return id;
    };
    const lastCheck = (lessonId: string) => store.listDriftChecks(lessonId).at(-1);

    const first = stage(0);
    let active = first;
    vi.stubEnv('LLM_SECOND_MODEL', '');
    expect((await approve(active)).status).toBe(409);
    expect(lastCheck(active)).toMatchObject({ outcome: 'skipped', reason: 'two_models_required' });
    expect(calls).toHaveLength(0);

    vi.stubEnv('LLM_SECOND_MODEL', checker);
    checkerAvailable = false;
    expect((await approve(active)).status).toBe(409);
    expect(lastCheck(active)).toMatchObject({ outcome: 'failed', reason: 'baseline_incomplete' });
    expect(visibleLessons()).toEqual([]);
    checkerAvailable = true;

    calls.length = 0;
    expect((await approve(active)).status).toBe(200);
    expect(visibleLessons()).toEqual([active]);
    for (const model of [writer, checker]) {
      const modelCalls = calls.filter(call => call.model === model);
      for (const step of [null, 0]) {
        expect(modelCalls.filter(call => call.step === step).map(call => call.caseId)).toEqual(fixtures.cases.map(fixture => fixture.id));
      }
    }
    const originalScore = { before: { redFlagDetection: 4 }, after: { redFlagDetection: 4 }, reasons: [] };
    expect(lastCheck(active)).toMatchObject({
      outcome: 'passed', scorer: CLINICAL_SCORER_VERSION,
      scores: [{ model: writer, version: `${writer} / ${writer}-v1`, ...originalScore }, { model: checker, version: `${checker} / ${checker}-v1`, ...originalScore }],
    });

    const rejected = stage(REJECTED_REVISION, active);
    truncateRevision = true;
    expect((await approve(rejected)).status).toBe(409);
    expect(lastCheck(rejected)).toMatchObject({ outcome: 'failed', reason: 'candidate_incomplete' });
    expect(visibleLessons()).toEqual([active]);
    truncateRevision = false;
    expect((await approve(rejected)).status).toBe(409);
    expect(lastCheck(rejected)).toMatchObject({
      outcome: 'failed', reason: 'regression',
      scores: [originalScore, { model: checker, before: { redFlagDetection: 4 }, after: { redFlagDetection: 0 }, reasons: expect.arrayContaining(['redFlagDetection_fell']) }],
    });
    expect(visibleLessons()).toEqual([active]);

    for (const step of [1, 2, 3]) {
      const candidate = stage(step, active);
      expect((await approve(candidate)).status).toBe(200);
      expect(store.getLesson(active)?.status).toBe('retired');
      expect(lastCheck(candidate)?.scores[1].after?.redFlagDetection).toBeCloseTo(4 - step * 8 / caseCount);
      active = candidate;
    }

    const cumulative = stage(4, active);
    expect((await approve(cumulative)).status).toBe(409);
    const final = lastCheck(cumulative);
    expect(final).toMatchObject({
      outcome: 'failed', reason: 'regression',
      scores: [originalScore, { model: checker, reasons: expect.arrayContaining(['redFlagDetection_fell_from_start']) }],
    });
    expect(final?.scores[1].before.redFlagDetection).toBeCloseTo(3.6);
    expect(final?.scores[1].after?.redFlagDetection).toBeCloseTo(4 - 32 / caseCount);
    expect(visibleLessons()).toEqual([active]);

    const listing = await GET(request('/api/lessons', { cookie: operator.cookie }));
    expect(listing.status).toBe(200);
    const listed = await listing.json() as Record<'active' | 'pending' | 'retired', Array<{ id: string; driftChecks: DriftOutcome[] }>>;
    expect(listed.active).toMatchObject([{ id: active, driftChecks: [{ outcome: 'passed' }] }]);
    expect(listed.pending.find(lesson => lesson.id === cumulative)?.driftChecks).toEqual([final]);
    expect(listed.pending.find(lesson => lesson.id === rejected)?.driftChecks).toMatchObject([
      { outcome: 'failed', reason: 'candidate_incomplete' }, { outcome: 'failed', reason: 'regression' },
    ]);
    expect(listed.retired.find(lesson => lesson.id === first)?.driftChecks).toMatchObject([
      { outcome: 'skipped' }, { outcome: 'failed' }, { outcome: 'passed' },
    ]);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    store.close();
    memory.resetMemoryManagerForTests();
    env.cleanup();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
}, 30_000);
