// @vitest-environment node
//
// REVIEW_01 Phase 0 (R1-01): extra checks for the Phase 1 fixes that the 27 tests
// do not cover on their own: the migration backfill (R1-02), manual linking (R1-05),
// loading a patient's saved chat (R1-10) and the delete confirmation (R1-38).
// Real routes, real storage and real migrations in a temporary folder.

import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let manager: InstanceType<typeof import('@/app/lib/memory').MemoryManager>;
let makeCase: (title: string) => { id: string };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const migrationsDir = () => path.join(env.dir, 'app/lib/memory/migrations');

function migrationFiles(): string[] {
  return fs
    .readdirSync(migrationsDir())
    .filter(file => file.endsWith('.sql'))
    .sort((a, b) => (a === 'init.sql' ? -1 : b === 'init.sql' ? 1 : a.localeCompare(b)));
}

beforeAll(async () => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  await memoryModule.initializeStorage();
  manager = new memoryModule.MemoryManager();
  const { getCaseManager } = await import('@/app/lib/cases');
  makeCase = title => getCaseManager().createCase('test-user', { title });
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

describe('R1-02: migration 018 owner backfill', () => {
  it('works on an empty database, and on data saved before it, without losing a row', () => {
    const files = migrationFiles();
    // 018 is the migration under test; later migrations (019 and on) apply after it, not instead of it.
    const last = '018_conversation_owner.sql';
    const at = files.indexOf(last);
    expect(at).toBeGreaterThan(-1);
    const migrate = (db: Database.Database, names: string[]) =>
      names.forEach(name => db.exec(fs.readFileSync(path.join(migrationsDir(), name), 'utf-8')));

    // Empty database: every migration applies cleanly.
    const empty = new Database(':memory:');
    migrate(empty, files);
    expect((empty.prepare('SELECT COUNT(*) AS n FROM conversations').get() as { n: number }).n).toBe(0);
    empty.close();

    // Data saved before the migration.
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    migrate(db, files.slice(0, at));
    db.exec(`
      INSERT INTO patient_cases (id, title) VALUES ('p1', 'Patient 1'), ('p2', 'Patient 2');
      INSERT INTO conversations (id, title, total_tokens) VALUES
        ('c_one', 'linked to one patient', 0),
        ('c_two', 'linked to two patients', 0),
        ('c_none', 'linked to nobody', 0);
      INSERT INTO case_conversations (case_id, conversation_id) VALUES
        ('p1', 'c_one'), ('p1', 'c_two'), ('p2', 'c_two');
      INSERT INTO messages (id, conversation_id, role, content) VALUES
        ('m1', 'c_one', 'user', 'one'), ('m2', 'c_two', 'user', 'two'), ('m3', 'c_none', 'user', 'none');
    `);
    db.exec(fs.readFileSync(path.join(migrationsDir(), last), 'utf-8'));

    const rows = db
      .prepare('SELECT id, owner_case_id AS owner, excluded_from_search AS excluded FROM conversations ORDER BY id')
      .all();
    expect(rows).toEqual([
      { id: 'c_none', owner: null, excluded: 1 }, // D13: saved, out of search
      { id: 'c_one', owner: 'p1', excluded: 0 }, // one patient: that patient owns it
      { id: 'c_two', owner: null, excluded: 1 }, // two patients: no safe owner, out of search
    ]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(3);
    expect((db.prepare('SELECT COUNT(*) AS n FROM case_conversations').get() as { n: number }).n).toBe(3);

    // A chat saved after the migration with no patient is searchable, not excluded.
    db.exec(`INSERT INTO conversations (id, title, total_tokens) VALUES ('c_new', 'new no-patient chat', 0)`);
    expect(
      (db.prepare(`SELECT excluded_from_search AS e FROM conversations WHERE id = 'c_new'`).get() as { e: number }).e
    ).toBe(0);

    // Deleting a patient never turns a chat into a no-patient chat: the database refuses.
    expect(() => db.exec(`DELETE FROM patient_cases WHERE id = 'p1'`)).toThrow(/FOREIGN KEY/);
    db.close();
  });
});

describe('R1-05: manual linking', () => {
  it('links an unowned conversation, refuses another patient\'s (409), and reports missing ones (404)', async () => {
    const { POST } = await import('@/app/api/cases/[id]/link/route');
    const link = (caseId: string, conversationId: string) =>
      POST(
        new NextRequest(`http://localhost/api/cases/${caseId}/link`, {
          method: 'POST',
          body: JSON.stringify({ conversationId }),
        }),
        ctx(caseId)
      );
    const ownerOf = (conversationId: string) =>
      memoryModule.getStorage().getConversationOwnership(conversationId)?.ownerCaseId;

    const a = makeCase('Link A');
    const b = makeCase('Link B');
    const unowned = manager.createConversation('An unowned chat', 'm', null, 'test-user');

    const linked = await link(a.id, unowned.id);
    expect(linked.status).toBe(201);
    expect(ownerOf(unowned.id)).toBe(a.id);

    // Linking again to the same patient is fine.
    expect((await link(a.id, unowned.id)).status).toBe(201);

    // Another patient owns it now: 409, and the owner is unchanged.
    const conflict = await link(b.id, unowned.id);
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { error: string }).error).toMatch(/already belongs to another patient/);
    expect(ownerOf(unowned.id)).toBe(a.id);

    expect((await link('case_missing', unowned.id)).status).toBe(404);
    expect((await link(a.id, 'conv_missing')).status).toBe(404);

    // A conversation left out of search before ownership existed can be claimed,
    // but stays out of search.
    const legacy = manager.createConversation('Legacy chat', 'm', null, 'test-user');
    memoryModule.getStorage().getDatabase().prepare('UPDATE conversations SET excluded_from_search = 1 WHERE id = ?').run(legacy.id);
    expect((await link(b.id, legacy.id)).status).toBe(201);
    expect(memoryModule.getStorage().getSearchableConversationIds(b.id, 'test-user')).not.toContain(legacy.id);
  });
});

describe('R1-10: a patient\'s saved chat', () => {
  it('returns only that patient\'s most recent conversation and its messages', async () => {
    const { GET } = await import('@/app/api/cases/[id]/chat/route');
    const get = (id: string) => GET(new NextRequest(`http://localhost/api/cases/${id}/chat`), ctx(id));

    const a = makeCase('Chat A');
    const b = makeCase('Chat B');
    const older = manager.createConversation('Older', 'm', a.id, 'test-user');
    await manager.saveMessage(older.id, 'user', 'Older question');
    await new Promise(resolve => setTimeout(resolve, 5));
    const newer = manager.createConversation('Newer', 'm', a.id, 'test-user');
    await manager.saveMessage(newer.id, 'user', 'Newer question');
    await manager.saveMessage(newer.id, 'assistant', 'Newer answer');
    const others = manager.createConversation('B chat', 'm', b.id, 'test-user');
    await manager.saveMessage(others.id, 'user', 'Only for B');

    const forA = (await (await get(a.id)).json()) as {
      caseTitle: string; conversationId: string; messages: Array<{ role: string; content: string }>;
    };
    expect(forA.caseTitle).toBe('Chat A');
    expect(forA.conversationId).toBe(newer.id);
    expect(forA.messages.map(m => m.content)).toEqual(['Newer question', 'Newer answer']);
    expect(JSON.stringify(forA)).not.toMatch(/Only for B|Older question/);

    // A patient with no chat, and a patient that does not exist.
    const empty = makeCase('Chat C');
    expect(await (await get(empty.id)).json()).toMatchObject({ conversationId: null, messages: [] });
    expect((await get('case_missing')).status).toBe(404);
  });
});

describe('R1-38: deleting a patient asks first', () => {
  it('without confirmation nothing is deleted and the preview is returned; with it, the patient and chats go', async () => {
    const { DELETE } = await import('@/app/api/cases/[id]/route');
    const { GET: preview } = await import('@/app/api/cases/[id]/deletion-preview/route');
    vi.spyOn((await import('@/app/lib/memory/rag')).RAGManager.prototype, 'deleteConversationEmbeddings').mockResolvedValue(undefined);
    const del = (id: string, confirm: boolean) =>
      DELETE(new NextRequest(`http://localhost/api/cases/${id}${confirm ? '?confirm=true' : ''}`, { method: 'DELETE' }), ctx(id));

    const patient = makeCase('Delete me');
    const chat = manager.createConversation('Chat to delete', 'm', patient.id, 'test-user');
    await manager.saveMessage(chat.id, 'user', 'one');
    await manager.saveMessage(chat.id, 'assistant', 'two');

    const shown = await preview(new NextRequest('http://localhost/x'), ctx(patient.id));
    expect(((await shown.json()) as { preview: Record<string, unknown> }).preview).toMatchObject({
      caseTitle: 'Delete me', conversations: 1, messages: 2,
    });

    const unconfirmed = await del(patient.id, false);
    expect(unconfirmed.status).toBe(409);
    expect(await unconfirmed.json()).toMatchObject({ requiresConfirmation: true, preview: { conversations: 1, messages: 2 } });
    const db = memoryModule.getStorage().getDatabase();
    expect((db.prepare('SELECT COUNT(*) AS n FROM patient_cases WHERE id = ?').get(patient.id) as { n: number }).n).toBe(1);

    const confirmed = await del(patient.id, true);
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({ success: true, conversationsDeleted: 1, warnings: [] });
    expect((db.prepare('SELECT COUNT(*) AS n FROM patient_cases WHERE id = ?').get(patient.id) as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE id = ?').get(chat.id) as { n: number }).n).toBe(0);
    expect((await del(patient.id, true)).status).toBe(404);
  });
});
