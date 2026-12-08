import { checkedLesson } from './helpers/checked-lesson';
// @vitest-environment node
//
// REVIEW_01 R1-53: user A cannot list, open, search or learn from user B's patients, including through
// Memory, uploaded documents, imaging and the lesson store; and a reviewer sees no patient data.
// Real guard, real routes, real storage and migrations in a temporary folder. Only the vector database
// is a stand-in (it honours the filter it is given, so a missing filter shows up as a leak).

import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { makeAccount, request, enableRealAuth, type TestAccount } from './helpers/auth';

enableRealAuth();

let env: Review01Env;
let A: TestAccount;
let B: TestAccount;
let R: TestAccount;
let O: TestAccount;
let memoryModule: typeof import('@/app/lib/memory');
let ragModule: typeof import('@/app/lib/memory/rag');

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
type Handler = (req: Request, context?: unknown) => Promise<Response>;

async function route(file: string, method: string): Promise<Handler> {
  const mod = (await import(`@/app/api/${file}/route`)) as Record<string, Handler>;
  return mod[method];
}

async function call(
  who: TestAccount,
  file: string,
  method: string,
  url: string,
  options: { id?: string; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, any> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const handler = await route(file, method);
  const response = await handler(request(url, { method, cookie: who.cookie, body: options.body }), options.id ? ctx(options.id) : undefined);
  const text = await response.text();
  let json: Record<string, any> = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    json = JSON.parse(text);
  } catch {
    json = { text };
  }
  return { status: response.status, json };
}

const ids = {} as Record<string, string>;

type Where = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
function allows(where: Where | undefined, row: { conversation_id: string }): boolean {
  if (!where) return true;
  if (Array.isArray(where.$and)) return where.$and.every((w: Where) => allows(w, row));
  const c = where.conversation_id;
  if (c?.$eq !== undefined) return c.$eq === row.conversation_id;
  if (c?.$in !== undefined) return c.$in.includes(row.conversation_id);
  return true;
}

beforeAll(async () => {
  env = enterTempApp('orthoai-own-');
  process.env.CHROMA_PORT = '1';
  process.env.LESSONS_DB_PATH = path.join(env.dir, '.data', 'lessons.db');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  ragModule = await import('@/app/lib/memory/rag');
  const retrievalModule = await import('@/app/lib/memory/rag/retrieval');
  vi.spyOn(ragModule.RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  vi.spyOn(retrievalModule.ChromaRetrieval.prototype, 'initialize').mockResolvedValue(undefined);
  vi.spyOn(retrievalModule.ChromaRetrieval.prototype, 'upsertDocumentEmbedding').mockResolvedValue(undefined);
  vi.spyOn(retrievalModule.ChromaRetrieval.prototype, 'search').mockImplementation(async (_q: string, _k?: number, filters?: unknown) => {
    const storage = memoryModule.getStorage();
    const rows = storage.getDatabase().prepare(`SELECT id, conversation_id FROM messages`).all() as Array<{ id: string; conversation_id: string }>;
    const wanted = rows.filter(row => allows(filters as Where, row));
    return storage.getMessagesByIds(wanted.map(row => row.id)).map(message => ({
      message,
      similarity_score: 0.9,
      conversation_summary: message.conversation_id,
      content_type: 'message' as const,
    }));
  });
  await memoryModule.initializeStorage();

  A = makeAccount('clinician-a', 'clinician');
  B = makeAccount('clinician-b', 'clinician');
  R = makeAccount('reviewer-r', 'reviewer');
  O = makeAccount('operator-o', 'operator');

  // Each clinician makes a patient through the real route.
  const a = await call(A, 'cases', 'POST', '/api/cases', { body: { title: 'Patient of A (Zebrafish A)', complaints: 'knee pain A' } });
  const b = await call(B, 'cases', 'POST', '/api/cases', { body: { title: 'Patient of B (Zebrafish B)', complaints: 'knee pain B' } });
  ids.caseA = a.json.case.id;
  ids.caseB = b.json.case.id;

  const manager = new memoryModule.MemoryManager();
  ids.chatA = manager.createConversation('A chat', 'm', ids.caseA, A.user.id).id;
  ids.chatB = manager.createConversation('B chat', 'm', ids.caseB, B.user.id).id;
  ids.generalA = manager.createConversation('A general', 'm', null, A.user.id).id;
  ids.generalB = manager.createConversation('B general', 'm', null, B.user.id).id;
  await manager.saveMessage(ids.chatA, 'user', 'Quokkaword note on patient A knee');
  await manager.saveMessage(ids.chatB, 'user', 'Quokkaword note on patient B knee');
  await manager.saveMessage(ids.generalA, 'user', 'Quokkaword general note by user A');
  await manager.saveMessage(ids.generalB, 'user', 'Quokkaword general note by user B');
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
  delete process.env.LESSONS_DB_PATH;
});

describe('R1-53: patients', () => {
  it('lists only the signed-in user\'s patients', async () => {
    const listA = await call(A, 'cases', 'GET', '/api/cases');
    const listB = await call(B, 'cases', 'GET', '/api/cases');
    expect(listA.json.cases.map((c: { id: string }) => c.id)).toEqual([ids.caseA]);
    expect(listB.json.cases.map((c: { id: string }) => c.id)).toEqual([ids.caseB]);
    expect(JSON.stringify(listA.json)).not.toMatch(/Zebrafish B/);
  });

  const routes: Array<[string, string, string]> = [
    ['cases/[id]', 'GET', ''],
    ['cases/[id]', 'PATCH', ''],
    ['cases/[id]/events', 'GET', '/events'],
    ['cases/[id]/events', 'POST', '/events'],
    ['cases/[id]/export', 'GET', '/export'],
    ['cases/[id]/dashboard', 'GET', '/dashboard'],
    ['cases/[id]/decision-support', 'GET', '/decision-support'],
    ['cases/[id]/decision-support', 'POST', '/decision-support'],
    ['cases/[id]/learning', 'GET', '/learning'],
    ['cases/[id]/learning', 'POST', '/learning'],
    ['cases/[id]/learning/corrections', 'GET', '/learning/corrections'],
    ['cases/[id]/learning/corrections', 'POST', '/learning/corrections'],
    ['cases/[id]/link', 'POST', '/link'],
    ['cases/[id]/chat', 'GET', '/chat'],
    ['cases/[id]/deletion-preview', 'GET', '/deletion-preview'],
    ['cases/[id]', 'DELETE', '?confirm=true'],
  ];

  it.each(routes)('%s %s: B\'s patient is 404 for A, and nothing of B\'s is in the answer', async (file, method, suffix) => {
    const body = method === 'GET' || method === 'DELETE' ? undefined : { event_type: 'note', conversationId: ids.chatB, sourceMessage: 'x', correctedRecommendation: 'y', strategyVariant: 'variant_a', title: 'renamed', action: 'record_experiment' };
    const result = await call(A, file, method, `/api/cases/${ids.caseB}${suffix}`, { id: ids.caseB, body });
    expect(result.status).toBe(404);
    expect(JSON.stringify(result.json)).not.toMatch(/Zebrafish B|knee pain B/);
  });

  it('left B\'s patient untouched after all of A\'s attempts', async () => {
    const mine = await call(B, 'cases/[id]', 'GET', `/api/cases/${ids.caseB}`, { id: ids.caseB });
    expect(mine.status).toBe(200);
    expect(mine.json.case.title).toBe('Patient of B (Zebrafish B)');
    expect(mine.json.events).toEqual([]);
  });

  it('refuses A a chat, a link or a new chat that touches B\'s patient or chat', async () => {
    const link = await call(A, 'cases/[id]/link', 'POST', `/api/cases/${ids.caseA}/link`, { id: ids.caseA, body: { conversationId: ids.chatB } });
    expect(link.status).toBe(404);
    const { validateChatScope } = await import('@/app/lib/cases/scope');
    expect(validateChatScope(A.user.id, ids.caseB, null)).toMatchObject({ ok: false, status: 404 });
    expect(validateChatScope(A.user.id, null, ids.chatB)).toMatchObject({ ok: false, status: 404 });
    expect(validateChatScope(A.user.id, ids.caseA, ids.chatA)).toMatchObject({ ok: true });
    const manager = new memoryModule.MemoryManager();
    expect(() => manager.createConversation('sneak', 'm', ids.caseB, A.user.id)).toThrow(/not found/);
  });

  it('keeps the learning summary, cross-patient tags and preference profile inside one user', async () => {
    const { getClinicalLearningManager } = await import('@/app/lib/clinical/learning');
    const { getCaseManager } = await import('@/app/lib/cases');
    const cases = getCaseManager();
    for (let i = 0; i < 8; i += 1) cases.createCase(B.user.id, { title: `B tag patient ${i}`, tags: ['only-b-tag'] });
    const learning = getClinicalLearningManager();
    expect(learning.getCrossCasePatterns(B.user.id, 10).map(p => p.pattern)).toContain('only-b-tag');
    expect(learning.getCrossCasePatterns(A.user.id, 10)).toEqual([]);
    learning.addCorrection({ caseId: ids.caseB, sourceMessage: 'q', correctedRecommendation: 'prefer surgery operative', subspecialty: null, diagnosisTag: null });
    expect(learning.getUserPreferenceProfile(B.user.id).surgicalLean).toBeGreaterThan(0);
    expect(learning.getUserPreferenceProfile(A.user.id)).toEqual({ conservativeLean: 0.5, surgicalLean: 0.5, evidenceLean: 0.5 });
  });

  it('refuses to delete B\'s patient for A, and A can delete their own', async () => {
    expect((await call(A, 'cases/[id]', 'DELETE', `/api/cases/${ids.caseB}?confirm=true`, { id: ids.caseB })).status).toBe(404);
    const temp = await call(A, 'cases', 'POST', '/api/cases', { body: { title: 'A temporary patient' } });
    const gone = await call(A, 'cases/[id]', 'DELETE', `/api/cases/${temp.json.case.id}?confirm=true`, { id: temp.json.case.id });
    expect(gone.status).toBe(200);
  });
});

describe('R1-53: Memory search', () => {
  const manager = () => new memoryModule.MemoryManager();
  const texts = (r: { retrieved_context: Array<{ message: { content: string } }> }) => r.retrieved_context.map(x => x.message.content).join(' | ');

  it('a patient chat finds only that patient\'s chat; a no-patient chat finds only that user\'s no-patient chats', async () => {
    process.env.RAG_HYBRID = 'true';
    const fromA = await manager().augmentWithMemory('quokkaword', 5, ids.chatA);
    expect(texts(fromA)).toMatch(/patient A/);
    expect(texts(fromA)).not.toMatch(/patient B|user B/);
    const generalA = await manager().augmentWithMemory('quokkaword', 5, ids.generalA);
    expect(texts(generalA)).toMatch(/user A/);
    expect(texts(generalA)).not.toMatch(/user B|patient B|patient A/);
    const generalB = await manager().augmentWithMemory('quokkaword', 5, ids.generalB);
    expect(texts(generalB)).toMatch(/user B/);
    expect(texts(generalB)).not.toMatch(/user A|patient A|patient B/);
  });

  it('naming another user\'s conversation finds nothing, even with the right user named', async () => {
    const rag = ragModule.getRAGManager();
    expect(await rag.retrieveSimilarMessages('quokkaword', 5, ids.chatB, false, A.user.id)).toEqual([]);
    expect(await rag.retrieveSimilarMessages('quokkaword', 5, ids.generalB, false, A.user.id)).toEqual([]);
    // No conversation and no user: nothing, never everything.
    expect(await rag.retrieveSimilarMessages('quokkaword', 5)).toEqual([]);
    // No conversation but a user: that user's no-patient chats only.
    expect(texts({ retrieved_context: await rag.retrieveSimilarMessages('quokkaword', 5, undefined, false, A.user.id) })).not.toMatch(/user B|patient/);
  });

  it('the profile and its consent belong to one user, and a profile copy carries its owner in the search filter', async () => {
    const m = manager();
    await m.saveUserProfile(A.user.id, 'role: surgeon A', true);
    expect(m.getUserProfile(A.user.id)?.profile).toBe('role: surgeon A');
    expect(m.getUserProfile(B.user.id)).toBeNull();
    expect(m.isProfileConsentGranted(A.user.id)).toBe(true);
    expect(m.isProfileConsentGranted(B.user.id)).toBe(false);
    const spy = vi.spyOn(ragModule.RAGManager.prototype, 'retrieveWithFilters');
    memoryModule.getStorage().updateUserProfileEmbeddingStatus(A.user.id, 'success');
    await m.augmentWithMemory('quokkaword', 5, ids.generalA);
    const profileCall = spy.mock.calls.find(([, filters]) => (filters as { content_type?: string }).content_type === 'user_profile');
    expect((profileCall?.[1] as { owner_user_id?: string }).owner_user_id).toBe(A.user.id);
    spy.mockClear();
    await m.augmentWithMemory('quokkaword', 5, ids.generalB);
    expect(spy.mock.calls.some(([, filters]) => (filters as { content_type?: string }).content_type === 'user_profile')).toBe(false);
    spy.mockRestore();
    // B clearing their profile does not touch A's.
    await m.clearUserProfile(B.user.id);
    expect(m.getUserProfile(A.user.id)).not.toBeNull();
  });

  it('lists a user\'s conversations without anyone else\'s', () => {
    const listed = manager().getAllConversations(A.user.id).map(c => c.id);
    expect(listed).toEqual(expect.arrayContaining([ids.chatA, ids.generalA]));
    expect(listed).not.toContain(ids.chatB);
    expect(listed).not.toContain(ids.generalB);
  });

  it('a vote cannot be tied to another user\'s conversation', async () => {
    const { patternRecognizer } = await import('@/app/lib/learning/patternRecognition');
    const spy = vi.spyOn(patternRecognizer, 'recordThemeFeedback').mockResolvedValue(undefined as never);
    await call(A, 'feedback', 'POST', '/api/feedback', { body: { feedback: 'negative', theme: 't', userMessage: 'm', conversationId: ids.chatB } });
    await call(A, 'feedback', 'POST', '/api/feedback', { body: { feedback: 'negative', theme: 't', userMessage: 'm', conversationId: ids.chatA } });
    expect(spy.mock.calls[0][5]).toBeUndefined();
    expect(spy.mock.calls[1][5]).toBe(ids.chatA);
    spy.mockRestore();
  });
});

describe('R1-53: imaging', () => {
  it('another user cannot list, read, change, delete, annotate or compare a study, or attach one to a patient they do not own', async () => {
    const made = await call(A, 'imaging', 'POST', '/api/imaging', { body: { study_type: 'x-ray', case_id: ids.caseA, description: 'knee film A' } });
    expect(made.status).toBe(201);
    const study = made.json.study.id as string;
    const second = (await call(A, 'imaging', 'POST', '/api/imaging', { body: { study_type: 'mri' } })).json.study.id as string;

    expect(JSON.stringify((await call(B, 'imaging', 'GET', '/api/imaging')).json)).not.toMatch(/knee film A/);
    expect((await call(A, 'imaging', 'GET', '/api/imaging')).json.studies).toHaveLength(2);
    expect((await call(B, 'imaging/[id]', 'GET', `/api/imaging/${study}`, { id: study })).status).toBe(404);
    expect((await call(B, 'imaging/[id]', 'PATCH', `/api/imaging/${study}`, { id: study, body: { description: 'hijack' } })).status).toBe(404);
    expect((await call(B, 'imaging/[id]', 'DELETE', `/api/imaging/${study}`, { id: study })).status).toBe(404);
    expect((await call(B, 'imaging/[id]/annotations', 'GET', `/api/imaging/${study}/annotations`, { id: study })).status).toBe(404);
    expect((await call(B, 'imaging/[id]/annotations', 'POST', `/api/imaging/${study}/annotations`, { id: study, body: { annotation_type: 'text', data: {} } })).status).toBe(404);
    expect((await call(B, 'imaging/comparisons', 'POST', '/api/imaging/comparisons', { body: { studyId1: study, studyId2: second } })).status).toBe(404);
    expect((await call(B, 'imaging/comparisons', 'GET', `/api/imaging/comparisons?studyId=${study}`)).json.comparisons ?? []).toEqual([]);
    expect((await call(B, 'imaging', 'POST', '/api/imaging', { body: { study_type: 'ct', case_id: ids.caseA } })).status).toBe(404);
    expect((await call(A, 'imaging/[id]', 'PATCH', `/api/imaging/${second}`, { id: second, body: { case_id: ids.caseB } })).status).toBe(404);

    const annotation = await call(A, 'imaging/[id]/annotations', 'POST', `/api/imaging/${study}/annotations`, { id: study, body: { annotation_type: 'text', data: { text: 'x' } } });
    expect(annotation.status).toBe(201);
    const annotationId = annotation.json.annotation.id as string;
    expect((await call(B, 'imaging/annotations/[id]', 'PATCH', `/api/imaging/annotations/${annotationId}`, { id: annotationId, body: { label: 'no' } })).status).toBe(404);
    expect((await call(B, 'imaging/annotations/[id]', 'DELETE', `/api/imaging/annotations/${annotationId}`, { id: annotationId })).status).toBe(404);
    expect((await call(A, 'imaging/[id]', 'GET', `/api/imaging/${study}`, { id: study })).json.study.description).toBe('knee film A');
  });
});

describe('R1-53: uploaded documents', () => {
  it('another user cannot list, read, search or delete them, but the installed guidelines are shared', async () => {
    // The upload path itself cannot be used here: chunkText never ends on main (a separate, older bug), so the rows are written directly.
    const db = memoryModule.getStorage().getDatabase();
    const addDocument = (id: string, owner: string, title: string, text: string) => {
      db.prepare(`INSERT INTO knowledge_documents (id, title, owner_user_id) VALUES (?, ?, ?)`).run(id, title, owner);
      db.prepare(`INSERT INTO knowledge_chunks (id, document_id, chunk_index, content) VALUES (?, ?, 0, ?)`).run(`chunk_${id}`, id, text);
    };
    const docId = 'doc_private_a';
    addDocument(docId, A.user.id, 'A private upload', 'Platypusword findings from a private clinic note.');
    const { getKnowledgeManager } = await import('@/app/lib/knowledge');
    const shared = { id: 'doc_shared' };
    addDocument(shared.id, 'shared', 'Installed guideline', 'Platypusword guideline text for everyone.');

    const listB = (await call(B, 'knowledge', 'GET', '/api/knowledge')).json.documents.map((d: { id: string }) => d.id);
    const listA = (await call(A, 'knowledge', 'GET', '/api/knowledge')).json.documents.map((d: { id: string }) => d.id);
    expect(listB).toEqual([shared.id]);
    expect(listA).toEqual(expect.arrayContaining([docId, shared.id]));
    expect((await call(B, 'knowledge/[id]', 'GET', `/api/knowledge/${docId}`, { id: docId })).status).toBe(404);
    expect((await call(B, 'knowledge/[id]', 'DELETE', `/api/knowledge/${docId}`, { id: docId })).status).toBe(404);
    // A user cannot delete a shared guideline either.
    expect((await call(A, 'knowledge/[id]', 'DELETE', `/api/knowledge/${shared.id}`, { id: shared.id })).status).toBe(404);
    expect((await call(B, 'knowledge/[id]', 'GET', `/api/knowledge/${shared.id}`, { id: shared.id })).status).toBe(200);

    const searchB = await getKnowledgeManager().search(B.user.id, 'platypusword');
    expect(searchB.map(r => r.document.id)).toEqual([shared.id]);
    const searchA = await getKnowledgeManager().search(A.user.id, 'platypusword');
    expect(searchA.map(r => r.document.id).sort()).toEqual([docId, shared.id].sort());
    expect((await call(A, 'knowledge/[id]', 'GET', `/api/knowledge/${docId}`, { id: docId })).status).toBe(200);
  });
});

describe('R1-53: lessons', () => {
  it('a lesson drawn from one user\'s patients reaches only that user; benchmark lessons reach everyone', async () => {
    const { LessonStore } = await import('@/app/lib/lessons/store');
    const { loadActiveLessons } = await import('@/app/lib/lessons/read');
    const store = new LessonStore();
    const make = (advice: string, origin: 'patients' | 'benchmark', owner: string | null) => {
      const id = store.insertPendingLesson({ kind: 'clinical', bodyArea: 'knee', subspecialty: 'sports', situation: 'sit', advice, reason: 'why', sources: ['pmid_1'], origin });
      store.setOwner(id, owner);
      store.setStatus(checkedLesson(store, id), 'active', 'operator', 'test');
      return id;
    };
    const forA = make('advice for A', 'patients', A.user.id);
    const forB = make('advice for B', 'patients', B.user.id);
    const forAll = make('advice for all', 'benchmark', null);
    store.close();
    expect(loadActiveLessons(A.user.id, () => true).map(l => l.id).sort()).toEqual([forA, forAll].sort());
    expect(loadActiveLessons(B.user.id, () => true).map(l => l.id).sort()).toEqual([forB, forAll].sort());
    expect(loadActiveLessons('someone-new').map(l => l.id)).toEqual([forAll]);
  });

  it('never counts patients of two users together toward the 7-patient group (D19)', async () => {
    const { groupByTopic } = await import('@/app/lib/lessons/loop');
    const corrections = [
      ...Array.from({ length: 4 }, (_, i) => ({ correctionId: `a${i}`, caseId: `ca${i}`, ownerUserId: A.user.id, text: 't', subspecialty: 'sports', diagnosisTag: 'acl', madeUp: false })),
      ...Array.from({ length: 4 }, (_, i) => ({ correctionId: `b${i}`, caseId: `cb${i}`, ownerUserId: B.user.id, text: 't', subspecialty: 'sports', diagnosisTag: 'acl', madeUp: false })),
    ];
    const groups = groupByTopic(corrections);
    expect(groups.map(g => [g.ownerUserId, g.patients]).sort()).toEqual([[A.user.id, 4], [B.user.id, 4]].sort());
  });

  it('reads each correction with its owner, and a lesson\'s sources only through its owner\'s patients', async () => {
    const { listLearningCorrections } = await import('@/app/lib/clinical/lessonSources');
    const { getClinicalLearningManager } = await import('@/app/lib/clinical/learning');
    const { getCaseManager } = await import('@/app/lib/cases');
    getCaseManager().updateCase(A.user.id, ids.caseA, {});
    memoryModule.getStorage().getDatabase().prepare(`UPDATE patient_cases SET exclude_from_learning = 0`).run();
    getClinicalLearningManager().addCorrection({ caseId: ids.caseA, sourceMessage: 'q', correctedRecommendation: 'rec', subspecialty: 's', diagnosisTag: null });
    const owners = new Set(listLearningCorrections().map(c => c.ownerUserId));
    expect(owners).toEqual(new Set([A.user.id, B.user.id]));
  });
});

describe('R1-53: a reviewer sees no patient data (Q14)', () => {
  it('the lessons screen shows lessons and counts, and no patient, chat or user text', async () => {
    const listed = await call(R, 'lessons', 'GET', '/api/lessons');
    expect(listed.status).toBe(200);
    const text = JSON.stringify(listed.json);
    for (const secret of ['Zebrafish', 'knee pain', 'Quokkaword', 'Platypusword', ids.caseA, ids.caseB, ids.chatA, ids.chatB, A.user.id, B.user.id]) {
      expect(text).not.toContain(secret);
    }
    expect((await call(O, 'lessons', 'GET', '/api/lessons')).status).toBe(200);
  });

  it('cannot use any patient route, and cannot approve a lesson', async () => {
    for (const [file, method, url, id] of [
      ['cases', 'GET', '/api/cases', undefined],
      ['cases/[id]', 'GET', `/api/cases/${ids.caseA}`, ids.caseA],
      ['imaging', 'GET', '/api/imaging', undefined],
      ['knowledge', 'GET', '/api/knowledge', undefined],
      ['llm', 'POST', '/api/llm', undefined],
      ['memory/metrics', 'GET', '/api/memory/metrics', undefined],
    ] as const) {
      expect((await call(R, file, method, url, { id, body: method === 'POST' ? {} : undefined })).status, file).toBe(403);
    }
    expect((await call(R, 'lessons', 'POST', '/api/lessons', { body: { action: 'approve', lessonId: 'x' } })).status).toBe(403);
    expect((await call(O, 'cases', 'GET', '/api/cases')).status).toBe(403);
  });
});
