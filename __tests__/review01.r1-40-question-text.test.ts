// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-40): question text is saved only in the patient's own chat.
// Real storage, real migrations, the real vote route and the real loggers. A made-up word is typed
// into a chat and sent through every path that used to copy question text (search log, retrieval
// metrics, theme feedback), then every text column of every table is searched for it.
// Also D11: a shared tag needs at least 7 different patients.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');

const WORD = 'Zorblaxquintet';

/** Every (table, column) where `needle` appears in a text column, with the number of rows. */
function whereFound(db: import('better-sqlite3').Database, needle: string): Array<{ table: string; column: string; rows: number }> {
  const found: Array<{ table: string; column: string; rows: number }> = [];
  const tables = db
    .prepare(`SELECT name FROM sqlite_master WHERE type IN ('table') AND name NOT LIKE 'sqlite_%'`)
    .all() as Array<{ name: string }>;
  for (const { name } of tables) {
    let columns: Array<{ name: string }>;
    try {
      columns = db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>;
    } catch {
      continue;
    }
    for (const { name: column } of columns) {
      try {
        const row = db
          .prepare(`SELECT COUNT(*) AS n FROM "${name}" WHERE CAST("${column}" AS TEXT) LIKE ?`)
          .get(`%${needle}%`) as { n: number };
        if (row.n > 0) found.push({ table: name, column, rows: row.n });
      } catch {
        // virtual-table internals that cannot be read this way
      }
    }
  }
  return found;
}

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1'; // nothing listens here: Chroma is "off"
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
});

describe('REVIEW_01 R1-40: question text stays in the patient chat', () => {
  it('a made-up word typed in a chat appears only in that patient\'s memory tables', async () => {
    const { getCaseManager } = await import('@/app/lib/cases');
    const { logRetrievalMetrics } = await import('@/app/lib/memory/metrics');
    const { POST } = await import('@/app/api/feedback/route');
    const { NextRequest } = await import('next/server');
    vi.spyOn(
      (await import('@/app/lib/memory/rag')).RAGManager.prototype,
      'processMessageForRAG'
    ).mockResolvedValue(undefined);

    const patient = getCaseManager().createCase('test-user', { title: 'R1-40 patient' });
    const manager = new memoryModule.MemoryManager();
    const chat = manager.createConversation('R1-40 chat', 'm', patient.id, 'test-user');
    await manager.saveMessage(chat.id, 'user', `Question that mentions ${WORD} in the history`);

    const storage = memoryModule.getStorage();
    const db = storage.getDatabase();

    // The three paths that used to copy the question.
    storage.logSearchQuery(2, 0.8, 7, chat.id);
    await logRetrievalMetrics({
      timestamp: Date.now(),
      conversationId: chat.id,
      sources: { conversationDense: 1, globalDense: 0, summaries: 0, profile: 0, ftsLexical: 1 },
      latency: { totalMs: 12, denseMs: 5 },
      topSimilarities: [0.8],
      flags: { hybrid: true, chunking: false, tokenBudget: 1000 },
    });
    const response = await POST(
      new NextRequest('http://localhost/api/feedback', {
        method: 'POST',
        body: JSON.stringify({
          feedback: 'positive',
          theme: 'clinical-consult',
          modelUsed: 'm',
          complexity: 40,
          conversationId: chat.id,
          userMessage: `Question that mentions ${WORD}`,
          content: `An answer that mentions ${WORD}`,
        }),
      })
    );
    expect(response.status).toBeLessThan(500);

    // The three statistics rows exist (the numbers are kept)...
    const count = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number }).n;
    expect(count('SELECT COUNT(*) AS n FROM search_queries WHERE conversation_id = ?', chat.id)).toBe(1);
    expect(count('SELECT COUNT(*) AS n FROM retrieval_metrics WHERE conversation_id = ?', chat.id)).toBe(1);
    // theme_feedback lives in the pattern recognizer's own database file.
    const { patternRecognizer } = await import('@/app/lib/learning/patternRecognition');
    const themeDb = (patternRecognizer as unknown as { db: import('better-sqlite3').Database }).db;
    expect(
      (themeDb.prepare('SELECT COUNT(*) AS n FROM theme_feedback WHERE conversation_id = ?').get(chat.id) as { n: number }).n
    ).toBe(1);
    // ...and hold no text.
    expect(db.prepare('SELECT query FROM search_queries WHERE conversation_id = ?').get(chat.id)).toEqual({ query: '' });
    expect(db.prepare('SELECT query FROM retrieval_metrics WHERE conversation_id = ?').get(chat.id)).toEqual({ query: '' });
    expect(themeDb.prepare('SELECT user_message FROM theme_feedback WHERE conversation_id = ?').get(chat.id)).toEqual({ user_message: '' });

    // The word is found in the patient's chat tables and nowhere else in the main database.
    const patientMemoryTables = /^(messages|messages_fts.*|message_chunks.*)$/;
    const found = whereFound(db, WORD);
    expect(found.some(f => f.table === 'messages')).toBe(true); // control: the search can see it
    const elsewhere = found.filter(f => !patientMemoryTables.test(f.table));
    expect(elsewhere).toEqual([]);
  });

  it('the old tables, and any other database file, hold no question text from these paths', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    // Every sqlite file the app created in this test directory: the word may be only in the chat files' messages.
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue; // never follow the link to the repo
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(db|sqlite)$/.test(entry.name)) files.push(full);
      }
    };
    walk(env.dir);
    expect(files.length).toBeGreaterThan(0);
    const Database = (await import('better-sqlite3')).default;
    memoryModule.getStorage().getDatabase().pragma('wal_checkpoint(TRUNCATE)');
    for (const file of files) {
      const other = new Database(file, { readonly: true });
      try {
        const bad = whereFound(other, WORD).filter(f => !/^(messages|messages_fts.*|message_chunks.*)$/.test(f.table));
        expect({ file: path.basename(file), bad }).toEqual({ file: path.basename(file), bad: [] });
      } finally {
        other.close();
      }
    }
  });

  it('D11: a shared tag appears only when at least 7 different patients carry it', async () => {
    const { getCaseManager } = await import('@/app/lib/cases');
    const { ClinicalLearningManager } = await import('@/app/lib/clinical/learning');
    const { MIN_PATIENTS_FOR_SHARED_LEARNING } = await import('@/app/lib/learning/limits');
    expect(MIN_PATIENTS_FOR_SHARED_LEARNING).toBe(7);

    const db = memoryModule.getStorage().getDatabase();
    const learning = new ClinicalLearningManager();
    const tag = (id: string, tags: string[]) =>
      db.prepare('UPDATE patient_cases SET tags = ? WHERE id = ?').run(JSON.stringify(tags), id);

    const patients = Array.from({ length: 7 }, (_, i) => getCaseManager().createCase('test-user', { title: `D11 patient ${i}` }));
    // Six patients carry "knee"; one patient also carries a rare tag; "shoulder" is on one patient twice.
    patients.slice(0, 6).forEach(p => tag(p.id, ['knee']));
    tag(patients[6].id, ['Rare-Name-Tag', 'shoulder', 'Shoulder']);
    expect(learning.getCrossCasePatterns('test-user', 10)).toEqual([]);

    // The seventh patient joins "knee": it is shared now. The rare tag and the doubled tag are not.
    tag(patients[6].id, ['knee', 'Rare-Name-Tag', 'shoulder', 'Shoulder']);
    const shared = learning.getCrossCasePatterns('test-user', 10);
    expect(shared.map(s => s.pattern)).toEqual(['knee']);
    expect(shared[0].count).toBe(7);
  });
});
