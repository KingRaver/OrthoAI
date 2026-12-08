// @vitest-environment node
//
// REVIEW_01 Phase 0 (R1-01): memory search scope and deletion, tests E3, E3b, E5, F11.
// Real storage, real migrations, real keyword (FTS) search, real deletion code.
// The vector database is a stand-in that honours the filter it is given: it returns
// every saved message that matches the filter, whatever the question, so any leak
// from a missing or wrong filter shows up.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { enterTempApp, foundInFiles, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let ragModule: typeof import('@/app/lib/memory/rag');
let retrievalModule: typeof import('@/app/lib/memory/rag/retrieval');
let manager: InstanceType<typeof import('@/app/lib/memory').MemoryManager>;
let makeCase: (title: string) => { id: string };

type Where = Record<string, unknown>;

function inScope(where: Where | undefined, conversationId: string): boolean {
  if (!where) return true;
  if (Array.isArray(where.$and)) return (where.$and as Where[]).every(w => inScope(w, conversationId));
  const byConversation = where.conversation_id as { $eq?: string; $in?: string[] } | undefined;
  if (byConversation) {
    if (byConversation.$eq !== undefined) return byConversation.$eq === conversationId;
    if (byConversation.$in !== undefined) return byConversation.$in.includes(conversationId);
  }
  const byType = where.content_type as { $eq?: string } | undefined;
  if (byType) return byType.$eq === 'message';
  return true;
}

async function say(conversationId: string, role: 'user' | 'assistant', content: string) {
  await manager.saveMessage(conversationId, role, content);
}

const texts = (results: Array<{ message: { content: string } }>) => results.map(r => r.message.content).join(' | ');

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1'; // nothing listens here: Chroma is "off"
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  ragModule = await import('@/app/lib/memory/rag');
  retrievalModule = await import('@/app/lib/memory/rag/retrieval');
  vi.spyOn(ragModule.RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);

  // Vector database stand-in that honours filters.
  vi.spyOn(retrievalModule.ChromaRetrieval.prototype, 'search').mockImplementation(
    async (_query: string, _topK?: number, filters?: unknown) => {
      const storage = memoryModule.getStorage();
      const rows = storage
        .getDatabase()
        .prepare(`SELECT id, conversation_id FROM messages ORDER BY created_at`)
        .all() as Array<{ id: string; conversation_id: string }>;
      const wanted = rows.filter(row => inScope(filters as Where | undefined, row.conversation_id));
      return storage.getMessagesByIds(wanted.map(row => row.id)).map(message => ({
        message,
        similarity_score: 0.9,
        conversation_summary: message.conversation_id,
        content_type: 'message' as const,
      }));
    }
  );

  await memoryModule.initializeStorage();
  const { getCaseManager } = await import('@/app/lib/cases');
  makeCase = title => getCaseManager().createCase('test-user', { title });
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
  delete process.env.RAG_HYBRID;
});

beforeEach(() => {
  manager = new memoryModule.MemoryManager();
});

describe('REVIEW_01 memory search scope (E3, E3b)', () => {
  for (const hybrid of [true, false]) {
    it(`E3 (hybrid search ${hybrid ? 'on' : 'off'}): patient B's new chat never finds patient A's text`, async () => {
      process.env.RAG_HYBRID = hybrid ? 'true' : 'false';
      const patientA = makeCase(`E3 A ${hybrid}`);
      const patientB = makeCase(`E3 B ${hybrid}`);
      const chatA = manager.createConversation('A first chat', 'm', patientA.id, 'test-user');
      await say(chatA.id, 'user', 'Zebrafish protocol notes for patient A');
      const noPatientChat = manager.createConversation('General chat', 'm', null, 'test-user');
      await say(noPatientChat.id, 'user', 'Zebrafish general teaching note with no patient');

      // Patient B's brand-new chat, which has no messages yet.
      const chatB = manager.createConversation('B new chat', 'm', patientB.id, 'test-user');
      const fromB = await manager.augmentWithMemory('zebrafish protocol', 5, chatB.id);
      expect(texts(fromB.retrieved_context)).not.toMatch(/patient A/);
      expect(texts(fromB.retrieved_context)).not.toMatch(/no patient/);

      // Control: patient A's own new chat does find patient A's older chat, and only that.
      const chatA2 = manager.createConversation('A second chat', 'm', patientA.id, 'test-user');
      const fromA = await manager.augmentWithMemory('zebrafish protocol', 5, chatA2.id);
      expect(texts(fromA.retrieved_context)).toMatch(/patient A/);
      expect(texts(fromA.retrieved_context)).not.toMatch(/no patient/);
    });
  }

  it('R1-61: an excluded conversation cannot use its ready summary, while an allowed one can', async () => {
    const allowed = manager.createConversation('Allowed summary', undefined, null, 'test-user');
    const excluded = manager.createConversation('Excluded summary', undefined, null, 'test-user');
    const storage = memoryModule.getStorage();
    for (const chat of [allowed, excluded]) {
      storage.saveConversationSummary(chat.id, chat.title);
      storage.updateConversationSummaryEmbeddingStatus(chat.id, 'success');
    }
    storage.getDatabase().prepare('UPDATE conversations SET excluded_from_search = 1 WHERE id = ?').run(excluded.id);
    const retrieve = vi.spyOn(ragModule.RAGManager.prototype, 'retrieveWithFilters').mockImplementation(async (_query, filters) => {
      if (filters.content_type !== 'conversation_summary' || !filters.conversation_id) return [];
      return [{
        content_type: 'conversation_summary', similarity_score: 1,
        message: { id: 'summary', conversation_id: filters.conversation_id, content: 'Synthetic summary', role: 'system', created_at: allowed.created_at },
      }];
    });
    try {
      const rag = new ragModule.RAGManager();
      for (const hybrid of ['true', 'false']) {
        process.env.RAG_HYBRID = hybrid;
        expect(texts(await rag.retrieveSimilarMessages('summary', 5, allowed.id))).toContain('Synthetic summary');
        expect(await rag.retrieveSimilarMessages('summary', 5, excluded.id)).toEqual([]);
      }
      expect(retrieve.mock.calls.some(([, filters]) => filters.content_type === 'conversation_summary' && filters.conversation_id === excluded.id)).toBe(false);
    } finally {
      retrieve.mockRestore();
      const pending = storage.pendingChromaDeletion('conversation', excluded.id);
      if (pending) storage.resolvePendingChromaDeletion(pending.id);
    }
  });

  it('E3b: a keyword search must name the conversations it may read; none, or an empty list, finds nothing', async () => {
    process.env.RAG_HYBRID = 'true';
    const patientA = makeCase('E3b A');
    const chatA = manager.createConversation('E3b A chat', 'm', patientA.id, 'test-user');
    await say(chatA.id, 'user', 'Quokka keyword text belonging to patient A');
    const generalChat = manager.createConversation('E3b general', 'm', null, 'test-user');
    await say(generalChat.id, 'user', 'Quokka keyword text with no patient');

    const retrieval = new retrievalModule.ChromaRetrieval({} as never);
    // No conversation given, or an empty list: nothing, never "everything".
    expect(await retrieval.ftsSearch('quokka', [])).toEqual([]);
    expect(await retrieval.ftsSearch('quokka', undefined as unknown as string[])).toEqual([]);
    // Only the conversations named are read.
    expect(texts(await retrieval.ftsSearch('quokka', [chatA.id]))).toMatch(/patient A/);
    expect(texts(await retrieval.ftsSearch('quokka', [chatA.id]))).not.toMatch(/no patient/);

    // A search from the no-patient chat reads only conversations with no patient.
    const askingChat = manager.createConversation('E3b asking', 'm', null, 'test-user');
    const found = await manager.augmentWithMemory('quokka', 5, askingChat.id);
    expect(texts(found.retrieved_context)).toMatch(/no patient/);
    expect(texts(found.retrieved_context)).not.toMatch(/patient A/);

    // A conversation that does not exist finds nothing.
    const unknown = await manager.augmentWithMemory('quokka', 5, 'conv_unknown');
    expect(unknown.retrieved_context).toEqual([]);
  });
});

describe('REVIEW_01 deleting a patient (E5) and a profile (F11)', () => {
  it('E5: deleting a patient deletes their chats everywhere; other patients keep theirs', async () => {
    const { deleteCaseWithChats } = await import('@/app/lib/cases/deletion');
    const { patternRecognizer } = await import('@/app/lib/learning/patternRecognition');
    vi.spyOn(ragModule.RAGManager.prototype, 'deleteConversationEmbeddings').mockResolvedValue(undefined);

    const doomed = makeCase('E5 patient to delete');
    const kept = makeCase('E5 patient to keep');
    const doomedChat = manager.createConversation('Doomed chat', 'm', doomed.id, 'test-user');
    await say(doomedChat.id, 'user', 'Quetzalcoatl was mentioned in this chat');
    await say(doomedChat.id, 'assistant', 'An answer that repeats Quetzalcoatl');
    const keptChat = manager.createConversation('Kept chat', 'm', kept.id, 'test-user');
    await say(keptChat.id, 'user', 'Axolotl stays with the other patient');

    const storage = memoryModule.getStorage();
    // Q20: the patient's imaging records go too (and the other patient's stay).
    const addStudy = (id: string, caseId: string, findings: string) =>
      storage.getDatabase()
        .prepare(`INSERT INTO imaging_studies (id, case_id, study_type, findings) VALUES (?, ?, 'xray', ?)`)
        .run(id, caseId, findings);
    addStudy('study_doomed', doomed.id, 'Findings that mention Quetzalcoatl');
    addStudy('study_kept', kept.id, 'Findings for the other patient');
    storage.logSearchQuery(1, 0.9, 5, doomedChat.id);
    await patternRecognizer.recordThemeFeedback(
      'clinical-consult', 'm', 0.9, 'positive', 50, doomedChat.id
    );

    const result = await deleteCaseWithChats(doomed.id, 'test-user');
    expect(result.deleted).toBe(true);
    expect(result.conversationsDeleted).toBe(1);
    expect(result.warnings).toEqual([]);

    const db = storage.getDatabase();
    const n = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
    expect(n('SELECT COUNT(*) AS n FROM patient_cases WHERE id = ?', doomed.id)).toBe(0);
    expect(n('SELECT COUNT(*) AS n FROM conversations WHERE id = ?', doomedChat.id)).toBe(0);
    expect(n('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', doomedChat.id)).toBe(0);
    expect(n('SELECT COUNT(*) AS n FROM imaging_studies WHERE case_id = ?', doomed.id)).toBe(0);
    expect(n('SELECT COUNT(*) AS n FROM imaging_studies WHERE id = ?', 'study_kept')).toBe(1);
    // The other patient is untouched.
    expect(n('SELECT COUNT(*) AS n FROM conversations WHERE id = ?', keptChat.id)).toBe(1);
    expect(n('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?', keptChat.id)).toBe(1);

    // The made-up word is in no database file. Control: the kept patient's word still is.
    db.pragma('wal_checkpoint(TRUNCATE)');
    expect(foundInFiles(env.dir, 'Quetzalcoatl')).toEqual([]);
    expect(foundInFiles(env.dir, 'Axolotl').length).toBeGreaterThan(0);
  });

  it('E5 (Chroma off): the deletion reports what is pending, and finishes when Chroma returns', async () => {
    const { deleteCaseWithChats } = await import('@/app/lib/cases/deletion');
    const spy = vi
      .spyOn(ragModule.RAGManager.prototype, 'deleteConversationEmbeddings')
      .mockRejectedValue(new Error('Chroma is off'));
    const patient = makeCase('E5 chroma off');
    const chat = manager.createConversation('Chroma off chat', 'm', patient.id, 'test-user');
    await say(chat.id, 'user', 'Some text');

    const result = await deleteCaseWithChats(patient.id, 'test-user');
    expect(result.deleted).toBe(true);
    expect(result.searchCopiesPending).toBe(1);
    expect(result.warnings.join(' ')).toMatch(/retried/);
    expect(memoryModule.getStorage().listPendingChromaDeletions().length).toBeGreaterThan(0);

    spy.mockResolvedValue(undefined);
    const retried = await manager.retryPendingDeletions();
    expect(retried.remaining).toBe(0);
  });

  it('F11: deleting the profile while Chroma is off reports the error, and the search copy is deleted once Chroma returns', async () => {
    await manager.saveUserProfile('test-user', 'Made-up profile text', true);
    expect(memoryModule.getStorage().getUserProfile('test-user')).not.toBeNull();

    // Real Chroma client pointed at a port nothing listens on.
    const result = await manager.updateProfileConsent('test-user', false);
    expect(manager.isProfileConsentGranted('test-user')).toBe(false);
    expect(result.complete).toBe(false);
    expect(result.error).toBeTruthy();
    expect(memoryModule.getStorage().getUserProfile('test-user')).toBeNull();
    expect(
      memoryModule.getStorage().listPendingChromaDeletions().some(p => p.target === 'profile_test-user')
    ).toBe(true);

    // The API reports it instead of returning success.
    const { DELETE } = await import('@/app/api/profile/route');
    const response = await DELETE(new Request('http://localhost/api/profile', { method: 'DELETE' }));
    expect(response.status).toBe(502);
    expect(((await response.json()) as { error: string }).error).toMatch(/search copy/);

    // Chroma comes back: the retry deletes the copy.
    const deleted: string[] = [];
    vi.spyOn(ragModule.RAGManager.prototype, 'deleteDocumentEmbedding').mockImplementation(async id => {
      deleted.push(id);
    });
    const retried = await manager.retryPendingDeletions();
    expect(deleted).toContain('profile_test-user');
    expect(retried.remaining).toBe(0);
  });
});
