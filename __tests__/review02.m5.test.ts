// @vitest-environment node
//
// REVIEW_02 R02-M5: `memory:reindex` rebuilds the collection from SQLite. Real storage; the vector
// store is replaced by a map. (The run against a real Chroma is recorded in the plan.)

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let reindexMemory: typeof import('@/app/lib/memory/reindex').reindexMemory;
const collection = new Map<string, string>();

beforeAll(async () => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();

  const { ChromaRetrieval } = await import('@/app/lib/memory/rag/retrieval');
  const p = ChromaRetrieval.prototype;
  vi.spyOn(p, 'initialize').mockResolvedValue(undefined);
  vi.spyOn(p, 'clear').mockImplementation(async () => collection.clear());
  vi.spyOn(p, 'addMessageEmbedding').mockImplementation(async message => {
    collection.set(message.id, message.content);
  });
  vi.spyOn(p, 'upsertDocumentEmbedding').mockImplementation(async (id, content) => {
    collection.set(id, content);
  });

  ({ reindexMemory } = await import('@/app/lib/memory/reindex'));
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

describe('R02-M5: rebuilding the collection from SQLite', () => {
  it('writes every searchable message, summary, profile and knowledge chunk, and nothing else', async () => {
    const storage = memoryModule.getStorage();
    const db = storage.getDatabase();
    const manager = memoryModule.getMemoryManager();

    const kept = manager.createConversation('kept', 'm', null, 'test-user');
    const hidden = manager.createConversation('left out of search', 'm', null, 'test-user');
    storage.saveMessage({ id: 'msg_marked_done', conversation_id: kept.id, role: 'user', content: 'already embedded once' });
    storage.saveMessage({ id: 'msg_no_record', conversation_id: kept.id, role: 'assistant', content: 'never recorded' });
    storage.saveMessage({ id: 'msg_hidden', conversation_id: hidden.id, role: 'user', content: 'must stay out' });
    storage.saveEmbeddingMetadata({
      id: 'emb_msg_marked_done',
      message_id: 'msg_marked_done',
      conversation_id: kept.id,
      embedding_status: 'success',
    });
    db.prepare('UPDATE conversations SET excluded_from_search = 1 WHERE id = ?').run(hidden.id);
    storage.saveConversationSummary(kept.id, 'summary text', 'hash');
    storage.saveUserProfile('test-user', 'profile text', 'hash');
    db.prepare(`INSERT INTO knowledge_documents (id, title, owner_user_id) VALUES ('doc_1', 'Guide', 'shared')`).run();
    db.prepare(`INSERT INTO knowledge_chunks (id, document_id, chunk_index, content) VALUES ('chunk_1', 'doc_1', 0, 'knowledge text')`).run();
    collection.set('stale', 'a copy with no original');

    const report = await reindexMemory();

    expect(report).toEqual({ messages: 2, summaries: 1, profiles: 1, knowledgeChunks: 1, failed: 0 });
    expect([...collection.keys()].sort()).toEqual(
      ['knowledge_chunk_1', 'msg_marked_done', 'msg_no_record', 'profile_test-user', `summary_${kept.id}`].sort()
    );
    expect(storage.getPendingEmbeddings(10).map(row => row.message_id)).toEqual(['msg_hidden']);
  });
});
