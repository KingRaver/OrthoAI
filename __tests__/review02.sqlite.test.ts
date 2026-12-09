// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { enterTempApp, foundInFiles, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let memory: typeof import('@/app/lib/memory');

beforeAll(async () => {
  env = enterTempApp();
  memory = await import('@/app/lib/memory');
  await memory.initializeStorage();
});

afterAll(() => {
  memory.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

it('R02-H4 searches for literal uppercase operators and ignores punctuation through all six builders', async () => {
  const { getSharedEmbeddings } = await import('@/app/lib/memory/rag/embeddings');
  const { ChromaRetrieval } = await import('@/app/lib/memory/rag/retrieval');
  const { KnowledgeManager } = await import('@/app/lib/knowledge');
  const { ClinicalKnowledgeBaseManager } = await import('@/app/lib/knowledge/clinicalKnowledgeBase');
  const { CodeLookupManager } = await import('@/app/lib/codes');
  const storage = memory.getStorage();
  const db = storage.getDatabase();
  const chat = memory.getMemoryManager().createConversation('Synthetic', 'm', null, 'test-user');
  storage.saveMessage({ id: 'm_fts', conversation_id: chat.id, role: 'user', content: 'OR' });
  db.exec(`
    INSERT INTO knowledge_documents (id, title, owner_user_id) VALUES ('doc_fts', 'Synthetic', 'test-user');
    INSERT INTO knowledge_chunks (id, document_id, chunk_index, content) VALUES ('chunk_fts', 'doc_fts', 0, 'OR');
    INSERT INTO knowledge_evidence (id, source_key, external_id, title, abstract_text) VALUES ('ev_fts', 'pubmed', 'mock', 'AND', 'AND');
    INSERT INTO clinical_reference_items (id, category, name, summary) VALUES ('ref_fts', 'implant', 'NOT', 'NOT');
    INSERT INTO icd10_codes (code, short_description) VALUES ('X99', 'OR');
    INSERT INTO cpt_codes (code, description) VALUES ('99999', 'AND');
    INSERT INTO drug_formulary (id, name) VALUES ('drug_fts', 'NOT');
  `);
  vi.spyOn(ChromaRetrieval.prototype, 'initialize').mockResolvedValue(undefined);
  const semanticSearch = vi.spyOn(ChromaRetrieval.prototype, 'search').mockResolvedValue([]);
  const query = '"OR" AND NOT';
  const retrieval = new ChromaRetrieval(getSharedEmbeddings());
  const documents = new KnowledgeManager();
  const clinical = new ClinicalKnowledgeBaseManager();
  const codes = new CodeLookupManager();
  expect((await retrieval.ftsSearch(query, [chat.id])).map(item => item.message.id)).toContain('m_fts');
  expect((await documents.search('test-user', query, { lexicalOnly: true })).map(item => item.chunk.id)).toContain('chunk_fts');
  expect(semanticSearch).not.toHaveBeenCalled();
  expect((await clinical.searchEvidence(query)).map(item => item.id)).toContain('ev_fts');
  expect(clinical.searchReferenceItems(query).map(item => item.id)).toContain('ref_fts');
  expect(codes.searchICD10(query).map(item => item.code)).toContain('X99');
  expect(codes.searchCPT(query).map(item => item.code)).toContain('99999');
  expect(codes.searchDrugs(query).map(item => item.id)).toContain('drug_fts');
});


it('R02-H2 removes legacy raw query text while retaining the metrics', async () => {
  const { SQLiteStorage } = await import('@/app/lib/memory/storage/sqlite');
  const path = `${env.dir}/.data/phase2-migration.db`;
  const legacyQuery = 'synthetic-canary-for-legacy-query-text';
  const old = new SQLiteStorage(path);
  try {
    await old.initialize();
    const db = old.getDatabase();
    db.prepare('DELETE FROM schema_migrations WHERE name = ?').run('025_clear_legacy_query_text.sql');
    db.prepare('INSERT INTO search_queries (id, query, response_time_ms) VALUES (?, ?, ?)').run('search-old', legacyQuery, 42);
    db.prepare('INSERT INTO retrieval_metrics (id, query, timestamp, latency_total_ms) VALUES (?, ?, ?, ?)').run('retrieval-old', legacyQuery, 1, 21);
    expect(foundInFiles(env.dir, legacyQuery).length).toBeGreaterThan(0);
  } finally {
    old.close();
  }
  const updated = new SQLiteStorage(path);
  try {
    await updated.initialize();
    const db = updated.getDatabase();
    expect(db.prepare('SELECT query, response_time_ms FROM search_queries').get()).toEqual({ query: '', response_time_ms: 42 });
    expect(db.prepare('SELECT query, latency_total_ms FROM retrieval_metrics').get()).toEqual({ query: '', latency_total_ms: 21 });
    expect(foundInFiles(env.dir, legacyQuery)).toEqual([]);
  } finally {
    updated.close();
  }
});
