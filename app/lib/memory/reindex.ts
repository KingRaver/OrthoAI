// R02-M5: rebuild the Chroma collection from SQLite, which holds the originals.
// Run with `npm run memory:reindex`. The same rules as normal saving apply: a chat that is left
// out of search stays out.

import { getStorage, initializeStorage } from './storage';
import { RAGManager } from './rag';
import { ChromaRetrieval } from './rag/retrieval';
import { getSharedEmbeddings } from './rag/embeddings';
import { resolveMemoryPreferences } from './preferences';

export interface ReindexReport {
  messages: number;
  summaries: number;
  profiles: number;
  knowledgeChunks: number;
  failed: number;
}

export async function reindexMemory(): Promise<ReindexReport> {
  await initializeStorage();
  const storage = getStorage();
  const db = storage.getDatabase();
  const retrieval = new ChromaRetrieval(getSharedEmbeddings());
  // Fails here, before anything is dropped, when Chroma or the embedding server is off.
  await retrieval.initialize();
  await retrieval.clear();

  const rag = new RAGManager();
  const report: ReindexReport = { messages: 0, summaries: 0, profiles: 0, knowledgeChunks: 0, failed: 0 };
  const searchable = (conversationId: string) => {
    const owner = storage.getConversationOwnership(conversationId);
    return Boolean(owner && !owner.excludedFromSearch);
  };

  // The collection is empty, so every message is waiting to be embedded again.
  db.prepare(
    `INSERT INTO embedding_metadata (id, message_id, conversation_id, embedding_status)
     SELECT 'emb_' || m.id, m.id, m.conversation_id, 'pending' FROM messages m
     WHERE NOT EXISTS (SELECT 1 FROM embedding_metadata e WHERE e.message_id = m.id)`
  ).run();
  db.prepare(`UPDATE embedding_metadata SET embedding_status = 'pending', chroma_id = NULL, error_message = NULL`).run();

  const preferences = resolveMemoryPreferences(storage);
  const statusOf = db.prepare(`SELECT embedding_status AS status FROM embedding_metadata WHERE id = ?`);
  for (const pending of storage.getPendingEmbeddings(Number.MAX_SAFE_INTEGER)) {
    if (!searchable(pending.conversation_id)) continue;
    const message = storage.getMessage(pending.message_id);
    if (!message) continue;
    // A message that already has chunks gets them back even if chunking is now off.
    const chunking = preferences.rag_chunking || storage.getMessageChunks(message.id).length > 0;
    await rag.processMessageForRAG(message, { ...preferences, rag_chunking: chunking });
    // processMessageForRAG records a failure instead of throwing it.
    const outcome = statusOf.get(pending.id) as { status: string } | undefined;
    if (outcome?.status === 'success') report.messages += 1;
    else report.failed += 1;
  }

  const summaries = db.prepare(`SELECT conversation_id AS id, summary FROM conversation_summaries`).all() as Array<{
    id: string;
    summary: string;
  }>;
  for (const { id, summary } of summaries) {
    if (!searchable(id)) continue;
    try {
      await rag.upsertConversationSummaryEmbedding(id, summary);
      storage.updateConversationSummaryEmbeddingStatus(id, 'success');
      report.summaries += 1;
    } catch (error) {
      storage.updateConversationSummaryEmbeddingStatus(id, 'failed', String(error));
      report.failed += 1;
    }
  }

  const profiles = db.prepare(`SELECT id, profile FROM user_profile`).all() as Array<{ id: string; profile: string }>;
  for (const { id, profile } of profiles) {
    try {
      await rag.upsertUserProfileEmbedding(id, profile);
      storage.updateUserProfileEmbeddingStatus(id, 'success');
      report.profiles += 1;
    } catch (error) {
      storage.updateUserProfileEmbeddingStatus(id, 'failed', String(error));
      report.failed += 1;
    }
  }

  const { getKnowledgeManager } = await import('@/app/lib/knowledge');
  const knowledge = await getKnowledgeManager().rebuildSearchCopies();
  report.knowledgeChunks = knowledge.written;
  report.failed += knowledge.failed;

  return report;
}
