import { buildFtsQuery } from '@/app/lib/search/fts';
import { getStorage } from '@/app/lib/memory';
import { getSharedEmbeddings } from '@/app/lib/memory/rag/embeddings';
import { ChromaRetrieval } from '@/app/lib/memory/rag/retrieval';
import { deduplicateAndRerank } from '@/app/lib/memory/rag/rerank';
import type { KnowledgeDocument, KnowledgeChunk, KnowledgeSearchResult } from './types';
import type { RetrievalResult } from '@/app/lib/memory/schemas';
import type { Where } from 'chromadb';
import { createHash } from 'crypto';

export interface KnowledgeIngestInput {
  title: string;
  content: string;
  source?: string | null;
  version?: string | null;
  subspecialty?: string | null;
  diagnosisTags?: string[];
  contentType?: string;
  publishedAt?: string | null;
}

export interface KnowledgeSearchOptions {
  limit?: number;
  subspecialty?: string;
  diagnosisTag?: string;
  condition?: string;
  documentId?: string;
  lexicalOnly?: boolean;
}

const DEFAULT_CHUNK_SIZE = 1200;
const DEFAULT_CHUNK_OVERLAP = 200;

type DbKnowledgeDocumentRow = {
  id: string;
  title: string;
  source: string | null;
  version: string | null;
  subspecialty: string | null;
  diagnosis_tags: string | null;
  content_type: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  owner_user_id: string | null;
};

type DbKnowledgeChunkRow = {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  created_at: string;
};

export function chunkText(text: string, chunkSize = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP): string[] {
  if (!text.trim()) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(text.length, start + chunkSize);
    const chunk = text.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
    // The last chunk ends the text. Stepping back by the overlap here would repeat it forever.
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

function normalizeTags(tags?: string[]): string[] {
  return (tags || [])
    .map(tag => tag.trim())
    .filter(Boolean);
}

function stringify(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return JSON.stringify(value);
}

function parseJson<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function generateId(prefix: string): string {
  const hash = createHash('sha1');
  hash.update(`${prefix}-${Date.now()}-${Math.random()}`);
  return `${prefix}_${hash.digest('hex').slice(0, 16)}`;
}

function tokenizeCondition(condition: string): string[] {
  return Array.from(
    new Set(
      condition
        .toLowerCase()
        .match(/[a-z0-9]{3,}/g) || []
    )
  );
}

function inferCondition(query: string): string | null {
  const normalized = query.toLowerCase();
  const knownConditions = [
    'acl tear',
    'meniscus tear',
    'rotator cuff tear',
    'lumbar stenosis',
    'disc herniation',
    'osteoarthritis',
    'fracture',
    'achilles rupture',
    'patellar instability',
  ];

  return knownConditions.find(condition => normalized.includes(condition)) || null;
}

/** Owner of the published guidelines the app installs itself. Every user can read them; no user can delete them. */
export const SHARED_OWNER = 'shared';

export class KnowledgeManager {
  private db = getStorage().getDatabase();
  private retrieval = new ChromaRetrieval(getSharedEmbeddings());
  private initialized = false;

  async initialize(): Promise<void> {
    if (this.initialized) return;
    await this.retrieval.initialize();
    this.initialized = true;
  }

  // R1-53: uploaded documents belong to the user who uploaded them. Every method takes the
  // signed-in user first; another user's document looks like one that does not exist.

  listDocuments(userId: string, limit = 50, offset = 0): KnowledgeDocument[] {
    const stmt = this.db.prepare(`
      SELECT * FROM knowledge_documents
      WHERE owner_user_id IN (?, 'shared')
      ORDER BY updated_at DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(userId, limit, offset) as DbKnowledgeDocumentRow[];
    return rows.map(row => this.mapDocument(row));
  }

  getDocument(userId: string, documentId: string): KnowledgeDocument | null {
    const stmt = this.db.prepare(`SELECT * FROM knowledge_documents WHERE id = ? AND owner_user_id IN (?, 'shared')`);
    const row = stmt.get(documentId, userId) as DbKnowledgeDocumentRow | undefined;
    if (!row) return null;
    return this.mapDocument(row);
  }

  /** A user can delete only a document they uploaded. */
  deleteDocument(userId: string, documentId: string): boolean {
    const owned = this.db
      .prepare(`SELECT 1 AS ok FROM knowledge_documents WHERE id = ? AND owner_user_id = ?`)
      .get(documentId, userId);
    if (!owned) return false;
    return this.removeDocument(documentId);
  }

  /**
   * For the app's own storage-limit housekeeping (clinicalKnowledgeBase). It removes any document, whoever
   * owns it, exactly as it did before login. Not reachable from a user request.
   */
  deleteDocumentForRetention(documentId: string): boolean {
    return this.removeDocument(documentId);
  }

  private removeDocument(documentId: string): boolean {
    const chunks = this.listChunksOf(documentId);
    for (const chunk of chunks) {
      this.retrieval.deleteDocumentEmbedding(`knowledge_${chunk.id}`).catch(() => {});
    }
    const stmt = this.db.prepare(`DELETE FROM knowledge_documents WHERE id = ?`);
    const result = stmt.run(documentId);
    return result.changes > 0;
  }

  listChunks(userId: string, documentId: string): KnowledgeChunk[] {
    if (!this.getDocument(userId, documentId)) return [];
    return this.listChunksOf(documentId);
  }

  private listChunksOf(documentId: string): KnowledgeChunk[] {
    const stmt = this.db.prepare(`
      SELECT * FROM knowledge_chunks
      WHERE document_id = ?
      ORDER BY chunk_index ASC
    `);
    const rows = stmt.all(documentId) as DbKnowledgeChunkRow[];
    return rows.map(row => this.mapChunk(row));
  }

  async ingestDocument(userId: string, input: KnowledgeIngestInput): Promise<KnowledgeDocument> {
    return this.ingest(userId, input);
  }

  /**
   * For the guidelines the app installs itself: readable by every user. They are installed even when
   * Chroma or the embedding server is off; keyword search works at once, and `npm run memory:reindex`
   * adds the search copies later.
   */
  async ingestSharedDocument(input: KnowledgeIngestInput): Promise<KnowledgeDocument> {
    return this.ingest(SHARED_OWNER, input, { searchCopyOptional: true });
  }

  private async ingest(
    ownerId: string,
    input: KnowledgeIngestInput,
    options: { searchCopyOptional?: boolean } = {}
  ): Promise<KnowledgeDocument> {
    let searchCopies = true;
    const skipSearchCopies = (error: unknown) => {
      if (!options.searchCopyOptional) throw error;
      searchCopies = false;
      console.warn(`[Knowledge] "${input.title}" was saved without its search copy. Run npm run memory:reindex later.`);
    };
    try {
      await this.initialize();
    } catch (error) {
      skipSearchCopies(error);
    }

    const id = generateId('doc');
    const now = new Date().toISOString();
    const diagnosisTags = normalizeTags(input.diagnosisTags);

    const stmt = this.db.prepare(`
      INSERT INTO knowledge_documents
      (id, title, source, version, subspecialty, diagnosis_tags, content_type, published_at, created_at, updated_at, owner_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      input.title,
      input.source || null,
      input.version || null,
      input.subspecialty || null,
      stringify(diagnosisTags),
      input.contentType || 'text',
      input.publishedAt || null,
      now,
      now,
      ownerId
    );

    const chunks = chunkText(input.content);
    const chunkStmt = this.db.prepare(`
      INSERT INTO knowledge_chunks
      (id, document_id, chunk_index, content, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < chunks.length; i += 1) {
      const chunkId = generateId('chunk');
      const chunk = chunks[i];
      chunkStmt.run(chunkId, id, i, chunk, now);
      if (!searchCopies) continue;

      try {
        await this.writeSearchCopy({
          chunkId,
          documentId: id,
          index: i,
          content: chunk,
          title: input.title,
          subspecialty: input.subspecialty || null,
          diagnosisTags,
          createdAt: now,
        });
      } catch (error) {
        skipSearchCopies(error);
      }
    }

    return this.getDocument(ownerId, id)!;
  }

  private async writeSearchCopy(chunk: {
    chunkId: string;
    documentId: string;
    index: number;
    content: string;
    title: string;
    subspecialty: string | null;
    diagnosisTags: string[];
    createdAt: string;
  }): Promise<void> {
    await this.retrieval.upsertDocumentEmbedding(`knowledge_${chunk.chunkId}`, chunk.content, {
      document_id: chunk.documentId,
      chunk_id: chunk.chunkId,
      chunk_index: chunk.index,
      title: chunk.title,
      subspecialty: chunk.subspecialty,
      diagnosis_tags: chunk.diagnosisTags.join(', '),
      content_type: 'knowledge_chunk',
      created_at: chunk.createdAt
    });
  }

  /** R02-M5: writes the search copy of every stored chunk again. For `npm run memory:reindex`. */
  async rebuildSearchCopies(): Promise<{ written: number; failed: number }> {
    await this.initialize();
    const rows = this.db.prepare(`
      SELECT c.id, c.document_id, c.chunk_index, c.content, c.created_at, d.title, d.subspecialty, d.diagnosis_tags
      FROM knowledge_chunks c
      JOIN knowledge_documents d ON d.id = c.document_id
    `).all() as Array<DbKnowledgeChunkRow & { title: string; subspecialty: string | null; diagnosis_tags: string | null }>;

    let written = 0;
    let failed = 0;
    for (const row of rows) {
      try {
        await this.writeSearchCopy({
          chunkId: row.id,
          documentId: row.document_id,
          index: row.chunk_index,
          content: row.content,
          title: row.title,
          subspecialty: row.subspecialty,
          diagnosisTags: parseJson<string[]>(row.diagnosis_tags) ?? [],
          createdAt: row.created_at,
        });
        written += 1;
      } catch {
        failed += 1;
      }
    }
    return { written, failed };
  }

  async search(userId: string, query: string, options: KnowledgeSearchOptions = {}): Promise<KnowledgeSearchResult[]> {
    if (!options.lexicalOnly) await this.initialize();

    const limit = options.limit || 8;
    // Only this user's documents are searched, in the vector store and in the text index.
    const ownedIds = (
      this.db.prepare(`SELECT id FROM knowledge_documents WHERE owner_user_id IN (?, 'shared')`).all(userId) as Array<{ id: string }>
    ).map(row => row.id);
    if (ownedIds.length === 0) return [];
    const semanticPromise = options.lexicalOnly ? Promise.resolve([]) : this.semanticSearch(query, limit, options, ownedIds);
    const ftsPromise = this.ftsSearch(query, limit, options, userId);

    const [semanticResults, ftsResults] = await Promise.all([semanticPromise, ftsPromise]);

    const merged = deduplicateAndRerank(semanticResults, ftsResults, query).slice(0, limit);

    const chunkIds = merged.map(result => result.message.id);
    const chunksById = this.getChunksByIds(chunkIds);

    const documentIds = Array.from(new Set(chunksById.map(chunk => chunk.document_id)));
    const documentsById = this.getDocumentsByIds(userId, documentIds);

    let results = merged
      .map(result => {
        const chunk = chunksById.find(c => c.id === result.message.id);
        if (!chunk) return null;
        const document = documentsById.find(doc => doc.id === chunk.document_id);
        if (!document) return null;
        return {
          document,
          chunk,
          similarity: result.similarity_score,
          fts_score: result.fts_score
        } as KnowledgeSearchResult;
      })
      .filter(Boolean) as KnowledgeSearchResult[];

    if (options.subspecialty) {
      const subspecialty = options.subspecialty.toLowerCase();
      results = results.filter(result =>
        (result.document.subspecialty || '').toLowerCase() === subspecialty
      );
    }

    if (options.diagnosisTag) {
      const needle = options.diagnosisTag.toLowerCase();
      results = results.filter(result =>
        result.document.diagnosis_tags.some(tag => tag.toLowerCase() === needle)
      );
    }

    const explicitCondition = options.condition?.trim() || inferCondition(query) || '';
    if (explicitCondition) {
      const conditionTokens = tokenizeCondition(explicitCondition);
      results = results
        .map(result => {
          const corpus = [
            result.document.title,
            result.document.diagnosis_tags.join(' '),
            result.chunk.content,
          ].join(' ').toLowerCase();

          const matchedTokens = conditionTokens.filter(token => corpus.includes(token));
          if (matchedTokens.length === 0) {
            return null;
          }

          const boost = Math.min(0.2, matchedTokens.length * 0.05);
          return {
            ...result,
            similarity: Math.min(1, result.similarity + boost),
          };
        })
        .filter(Boolean) as KnowledgeSearchResult[];

      results.sort((a, b) => b.similarity - a.similarity);
    }

    return results;
  }

  private async semanticSearch(
    query: string,
    limit: number,
    options: KnowledgeSearchOptions,
    ownedDocumentIds: string[]
  ): Promise<RetrievalResult[]> {
    const filters: Where[] = [
      { content_type: { $eq: 'knowledge_chunk' } },
      { document_id: { $in: ownedDocumentIds } }
    ];

    if (options.documentId) {
      filters.push({ document_id: { $eq: options.documentId } });
    }

    if (options.subspecialty) {
      filters.push({ subspecialty: { $eq: options.subspecialty } });
    }

    return this.retrieval.search(query, limit, { $and: filters });
  }

  private async ftsSearch(
    query: string,
    limit: number,
    options: KnowledgeSearchOptions,
    userId: string
  ): Promise<RetrievalResult[]> {
    const ftsQuery = buildFtsQuery(query);

    if (!ftsQuery) return [];

    let sql = `
      SELECT f.chunk_id, f.document_id, f.content, bm25(knowledge_chunks_fts) as bm25_score
      FROM knowledge_chunks_fts f
      WHERE f.content MATCH ?
        AND f.document_id IN (SELECT id FROM knowledge_documents WHERE owner_user_id IN (?, 'shared'))
    `;

    const params: Array<string | number> = [ftsQuery, userId];

    if (options.documentId) {
      sql += ' AND f.document_id = ?';
      params.push(options.documentId);
    }

    sql += ` ORDER BY bm25_score ASC LIMIT ?`;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as Array<{
      chunk_id: string;
      document_id: string;
      content: string;
      bm25_score: number;
    }>;

    return rows.map(row => {
      const normalizedScore = row.bm25_score <= 0 ? 1 : 1 / (1 + row.bm25_score);
      return {
        message: {
          id: row.chunk_id,
          conversation_id: row.document_id,
          role: 'system',
          content: row.content,
          created_at: new Date().toISOString()
        },
        similarity_score: normalizedScore,
        conversation_summary: row.document_id,
        content_type: 'knowledge_chunk',
        fts_score: row.bm25_score
      };
    });
  }

  private getChunksByIds(chunkIds: string[]): KnowledgeChunk[] {
    if (chunkIds.length === 0) return [];
    const placeholders = chunkIds.map(() => '?').join(', ');
    const rows = this.db.prepare(
      `SELECT * FROM knowledge_chunks WHERE id IN (${placeholders})`
    ).all(...chunkIds) as DbKnowledgeChunkRow[];
    return rows.map(row => this.mapChunk(row));
  }

  private getDocumentsByIds(userId: string, documentIds: string[]): KnowledgeDocument[] {
    if (documentIds.length === 0) return [];
    const placeholders = documentIds.map(() => '?').join(', ');
    const rows = this.db.prepare(
      `SELECT * FROM knowledge_documents WHERE owner_user_id IN (?, 'shared') AND id IN (${placeholders})`
    ).all(userId, ...documentIds) as DbKnowledgeDocumentRow[];
    return rows.map(row => this.mapDocument(row));
  }

  private mapDocument(row: DbKnowledgeDocumentRow): KnowledgeDocument {
    return {
      id: row.id,
      title: row.title,
      source: row.source,
      version: row.version,
      subspecialty: row.subspecialty,
      diagnosis_tags: parseJson<string[]>(row.diagnosis_tags) || [],
      content_type: row.content_type || 'text',
      published_at: row.published_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      shared: row.owner_user_id === SHARED_OWNER
    };
  }

  private mapChunk(row: DbKnowledgeChunkRow): KnowledgeChunk {
    return {
      id: row.id,
      document_id: row.document_id,
      chunk_index: row.chunk_index,
      content: row.content,
      created_at: row.created_at
    };
  }
}

let sharedKnowledgeManager: KnowledgeManager | null = null;

export function getKnowledgeManager(): KnowledgeManager {
  if (!sharedKnowledgeManager) {
    sharedKnowledgeManager = new KnowledgeManager();
  }
  return sharedKnowledgeManager;
}
