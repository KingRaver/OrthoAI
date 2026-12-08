// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { enableRealAuth, makeAccount, request } from './helpers/auth';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

enableRealAuth();

const sourceId = 'guidance_article';
const articleUrl = 'https://example.test/guidance';
const guidance = {
  situation: 'At the follow-up visit, two knee measurements are compared.',
  advice: 'Document the range of motion in degrees.',
  reason: 'The measurements give a clear baseline.',
};
const individual = 'The prior measurement was made for the person who takes the books around in a van.';
const fullAbstract = [...Object.values(guidance), individual].join(' ');
const cleanDraft = { ...guidance, advice: 'Write down the range of motion in degrees.' };
const reply = (fields: typeof guidance, source = sourceId) => JSON.stringify({
  body_area: 'general',
  subspecialty: 'general orthopedics',
  ...fields,
  source: [source],
  kind: 'clinical',
});

let env: Review01Env;
let memory: typeof import('@/app/lib/memory');
let operator: ReturnType<typeof makeAccount>;
let reviewer: ReturnType<typeof makeAccount>;

beforeAll(async () => {
  env = enterTempApp('orthoai-guidance-');
  vi.stubEnv('ORTHOAI_REQUIRE_ENCRYPTED_DATA', 'false');
  vi.stubEnv('LESSONS_DB_PATH', `${env.dir}/.data/lessons.db`);
  vi.stubEnv('CHROMA_PORT', '1');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  memory = await import('@/app/lib/memory');
  await memory.initializeStorage();
  operator = makeAccount('guidance-operator', 'operator');
  reviewer = makeAccount('guidance-reviewer', 'reviewer');
  memory.getStorage().getDatabase().prepare(`
    INSERT INTO knowledge_evidence (id, source_key, external_id, title, abstract_text, url)
    VALUES (?, 'pubmed', ?, 'Guidance test article', ?, ?)
  `).run(sourceId, sourceId, fullAbstract, articleUrl);
});

afterAll(() => {
  memory.resetMemoryManagerForTests();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  env.cleanup();
});

it('offers only reviewed excerpts and refuses unsupported replies before the review queue', async () => {
  const { GET, POST } = await import('@/app/api/lessons/guidance/route');
  const { GET: listLessons } = await import('@/app/api/lessons/route');
  const { getCaseManager } = await import('@/app/lib/cases');
  const { ClinicalLearningManager } = await import('@/app/lib/clinical/learning');
  const { runLearningRound } = await import('@/app/lib/learning/rounds');
  const { withLessonStore } = await import('@/app/lib/learning/forgetting');
  const { toDraftContext } = await import('@/app/lib/learning/privacyContext');
  const { validateDraft } = await import('@/app/lib/lessons/validator');
  const { approveFixtureGuidance } = await import('./helpers/approved-guidance');
  const path = '/api/lessons/guidance';
  const review = async () => {
    const response = await GET(request(`${path}?q=${sourceId}`, { cookie: operator.cookie }));
    expect(response.status).toBe(200);
    return (await response.json()).articles[0] as { revision: string; sentences: string[]; approved: number[]; url: string };
  };
  const save = (revision: string, selected: number[], cookie = operator.cookie) => POST(request(path, {
    method: 'POST', cookie, body: { id: sourceId, revision, selected },
  }));
  const lessons = async () => (await listLessons(request('/api/lessons', { cookie: operator.cookie }))).json();
  const day = (offset: number) => new Date(Date.UTC(2026, 11, 8 + offset));
  const run = (offset: number, draft: (prompt: string) => Promise<string>) => runLearningRound({
    scheduled: false,
    now: day(offset),
    draft,
    detector: async () => [],
    answer: async () => 'Document the movement.',
    testRuns: 1,
    caseLimit: 6,
    testConfig: { redFlagFloor: null, maxCaseRedFlagLoss: 1, minGainVisible: 0 },
    policy: { real: 0, rehearsal: 0 },
  });

  // No evidence approval means no draft call and no cooldown.
  const uncalled = vi.fn<(prompt: string) => Promise<string>>();
  expect(await run(0, uncalled)).toEqual({ ran: false, reason: 'no_approved_guidance' });
  expect(uncalled).not.toHaveBeenCalled();

  const initial = await review();
  expect(initial).toMatchObject({ approved: [], url: articleUrl, sentences: [...Object.values(guidance), individual] });
  expect((await save(initial.revision, [0, 1, 2], reviewer.cookie)).status).toBe(403);
  expect((await save(initial.revision, [99])).status).toBe(400);
  expect((await save(initial.revision, [0, 1, 2])).status).toBe(200);
  expect((await save(initial.revision, [3])).status).toBe(409);

  const manager = getCaseManager();
  const learning = new ClinicalLearningManager();
  for (let index = 0; index < 3; index += 1) {
    const patient = manager.createCase('rehearsal-owner', { title: `Recreated case ${index}`, made_up: true });
    learning.addCorrection({
      caseId: patient.id,
      sourceMessage: 'The knee movement angle is in the note.',
      correctedRecommendation: 'Compare the measurements and clarify the number of degrees.',
      diagnosisTag: 'knee measurement',
    });
  }

  expect(await run(0, async prompt => {
    expect(prompt).toContain(`- ${sourceId}: ${Object.values(guidance).join(' ')}`);
    expect(prompt).not.toContain(individual);
    return reply({ ...cleanDraft, reason: `${cleanDraft.reason} ${individual}` });
  })).toMatchObject({ ran: true, drafted: 1, accepted: 0, rejected: 1 });
  expect(await lessons()).toMatchObject({ pending: [] });
  withLessonStore(store => {
    expect(store.listByStatus('pending')).toEqual([]);
    expect(store.listRejects()).toContainEqual({ layer: 'privacy', reasonCode: 'L4c_unsupported_claim' });
  });

  expect(await run(1, async () => reply(cleanDraft))).toMatchObject({ ran: true, drafted: 1, accepted: 1, rejected: 0 });
  const queued = await lessons();
  expect(queued.pending).toHaveLength(1);
  const queuedId = queued.pending[0].id as string;
  expect(queued.pending[0]).toMatchObject({ advice: cleanDraft.advice, citations: [{ id: sourceId, url: articleUrl }] });

  const fromAnotherSource = await run(2, async () => reply(cleanDraft, 'other_article'));
  expect(fromAnotherSource).toMatchObject({ ran: true, rejected: 1 });

  approveFixtureGuidance('partial_article', 'Partial guidance', [guidance.situation]);
  const offered = toDraftContext([sourceId, 'partial_article'], () => ({ ok: true }));
  expect(await validateDraft(reply(cleanDraft, 'partial_article'), offered)).toMatchObject({
    ok: false, layer: 'privacy', code: 'L4c_unsupported_claim',
  });

  expect(await run(3, async () => {
    expect((await save((await review()).revision, [])).status).toBe(200);
    return reply(cleanDraft);
  })).toMatchObject({ ran: true, rejected: 1 });
  expect(await lessons()).toMatchObject({ pending: [], withheldForGuidance: 1 });
  withLessonStore(store => {
    expect(store.getLesson(queuedId)?.status).toBe('pending');
    expect(store.listRejects()).toContainEqual({ layer: 'privacy', reasonCode: 'L4c_guidance_missing' });
  });

  const beforeRefresh = await review();
  expect((await save(beforeRefresh.revision, [0, 1, 2])).status).toBe(200);
  const beforeContentChange = await review();
  memory.getStorage().getDatabase().prepare('UPDATE knowledge_evidence SET abstract_text = ? WHERE id = ?')
    .run(`${fullAbstract} A later note was appended.`, sourceId);
  expect((await save(beforeContentChange.revision, [0, 1, 2])).status).toBe(409);
  expect((await review()).approved).toEqual([]);
  expect(await lessons()).toMatchObject({ pending: [], withheldForGuidance: 1 });
});
