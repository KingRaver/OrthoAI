// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-41): the lesson store (`lessons.db`) and the patient store cannot reach each other.
// Real files, real SQLite. Covers section 5 of specs/PRIVATE_LEARNING.md:
//   - no table can hold a patient ID or chat text, and a planted ID or text is refused;
//   - the lesson code cannot return chat text, and the patient files hold no lesson;
//   - no import, direct or indirect, joins the two sides, in either direction (also dynamic import and require).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import type { NewLesson } from '@/app/lib/lessons/store';

const REPO = fileURLToPath(new URL('..', import.meta.url));

// ---------------------------------------------------------------- import walker

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm;
const EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js'];

/** Resolve an import written in `fromFile` to a file inside `root`, or null for packages and missing files. */
function resolveImport(root: string, fromFile: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.join(root, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec);
  else return null; // a package
  for (const candidate of [base, ...EXTENSIONS.map(ext => base + ext), ...EXTENSIONS.map(ext => path.join(base, 'index' + ext))]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function listSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every file reachable from `starts` by following imports (direct and indirect, static and dynamic). */
function reachable(root: string, starts: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...starts];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(IMPORT_RE)) {
      const target = resolveImport(root, file, match[1]);
      if (target && !seen.has(target)) queue.push(target);
    }
  }
  return seen;
}

const inside = (root: string, dir: string, file: string) => file.startsWith(path.join(root, dir) + path.sep);

const PATIENT_SIDE = [
  'app/lib/memory',
  'app/lib/cases',
  'app/lib/clinical',
  'app/lib/knowledge',
  'app/lib/imaging',
];
const PATIENT_FILES = ['app/lib/learning/patternRecognition.ts'];
const LESSON_SIDE = 'app/lib/lessons';

function patientSideFiles(root: string): string[] {
  return [
    ...PATIENT_SIDE.flatMap(dir => listSourceFiles(path.join(root, dir))),
    ...PATIENT_FILES.map(file => path.join(root, file)).filter(file => fs.existsSync(file)),
  ];
}
const isPatientSide = (root: string, file: string) =>
  PATIENT_SIDE.some(dir => inside(root, dir, file)) || PATIENT_FILES.some(f => file === path.join(root, f));

// ---------------------------------------------------------------- store tests

let env: Review01Env;
let storeModule: typeof import('@/app/lib/lessons/store');
let memoryModule: typeof import('@/app/lib/memory');

const lesson = (over: Partial<NewLesson> = {}): NewLesson => ({
  kind: 'clinical',
  bodyArea: 'knee',
  subspecialty: 'sports',
  situation: 'A young athlete with a pivoting injury and a large effusion.',
  advice: 'Check for a locked knee before assuming a simple sprain.',
  reason: 'A displaced meniscal tear can block extension and needs earlier imaging.',
  sources: ['evidence_1'],
  ...over,
});

beforeAll(async () => {
  env = enterTempApp();
  process.env.CHROMA_PORT = '1';
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  storeModule = await import('@/app/lib/lessons/store');
  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
  delete process.env.CHROMA_PORT;
});

describe('REVIEW_01 R1-41: the lesson store holds lessons and nothing else', () => {
  it('stores a pending lesson, with an audit row, in its own file', () => {
    const store = new storeModule.LessonStore();
    try {
      const id = store.insertPendingLesson(lesson());
      const pending = store.listByStatus('pending');
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ id, status: 'pending', kind: 'clinical', bodyArea: 'knee', sources: ['evidence_1'] });
      expect(store.listActiveLessons()).toEqual([]); // nothing reaches the chat until it is approved (R1-45)
    } finally {
      store.close();
    }
    expect(fs.existsSync(path.join(env.dir, '.data', 'lessons.db'))).toBe(true);
  });

  it('refuses a patient ID, a conversation ID or a chat text as a field, and never echoes the value', () => {
    const store = new storeModule.LessonStore();
    try {
      const planted = 'Planted-chat-text-Quillfeather';
      for (const field of ['patientId', 'caseId', 'conversationId', 'sourceMessage', 'messageText']) {
        let message = '';
        try {
          store.insertPendingLesson({ ...lesson(), [field]: planted } as unknown as NewLesson);
        } catch (error) {
          expect(error).toBeInstanceOf(storeModule.LessonStoreRefusal);
          message = (error as Error).message;
        }
        expect(message).toContain(field);
        expect(message).not.toContain(planted);
      }
      expect(store.listByStatus('pending').filter(l => JSON.stringify(l).includes('Quillfeather'))).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('the tables themselves refuse long text, bad values and any patient column', () => {
    const store = new storeModule.LessonStore();
    try {
      // The code refuses these through the table rules (the same numbers as the format).
      expect(() => store.insertPendingLesson(lesson({ situation: 'x'.repeat(201) }))).toThrow(storeModule.LessonStoreRefusal);
      expect(() => store.insertPendingLesson(lesson({ advice: 'x'.repeat(401) }))).toThrow(storeModule.LessonStoreRefusal);
      expect(() => store.insertPendingLesson(lesson({ reason: 'x'.repeat(301) }))).toThrow(storeModule.LessonStoreRefusal);
      expect(() => store.insertPendingLesson(lesson({ situation: '' }))).toThrow(storeModule.LessonStoreRefusal);
      expect(() => store.insertPendingLesson(lesson({ sources: ['a', 'b', 'c', 'd'] }))).toThrow(storeModule.LessonStoreRefusal);
      expect(() => store.insertPendingLesson(lesson({ kind: 'anything' as never }))).toThrow(storeModule.LessonStoreRefusal);

      // A direct write that tries to add a patient ID or a chat text cannot, because there is no such column.
      const raw = new Database(path.join(env.dir, '.data', 'lessons.db'));
      try {
        expect(() => raw.prepare(`INSERT INTO lessons (id, patient_id) VALUES ('x', 'case_123')`).run()).toThrow(/no column/i);
        expect(() => raw.prepare(`INSERT INTO lessons (id, source_message) VALUES ('x', 'planted')`).run()).toThrow(/no column/i);
        // Over-long text written straight to the table is refused by the table's own rule.
        expect(() =>
          raw
            .prepare(
              `INSERT INTO lessons (id, status, kind, body_area, subspecialty, situation, advice, reason, sources, created_at, updated_at)
               VALUES ('y', 'pending', 'clinical', 'knee', 'sports', ?, 'a', 'b', '[]', 'now', 'now')`
            )
            .run('z'.repeat(5000))
        ).toThrow(/CHECK/);
      } finally {
        raw.close();
      }
    } finally {
      store.close();
    }
  });

  it('no column in the file can hold a patient ID, a conversation ID or a message', () => {
    const store = new storeModule.LessonStore();
    try {
      const columns = store.describeColumns();
      expect(columns.length).toBeGreaterThan(10);
      const forbidden = columns.filter(c => /patient|case|conversation|message|chat|transcript|note|history/i.test(c.column));
      expect(forbidden).toEqual([]);
    } finally {
      store.close();
    }
  });

  it('the lesson code cannot return chat text, and the patient files hold no lesson', async () => {
    const CHAT_WORD = 'Zibblequartz';
    const LESSON_WORD = 'Wumpuskettle';
    const manager = new memoryModule.MemoryManager();
    vi.spyOn((await import('@/app/lib/memory/rag')).RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
    const chat = manager.createConversation('R1-41 chat', 'm', null, 'test-user');
    await manager.saveMessage(chat.id, 'user', `Patient question with ${CHAT_WORD} in it`);

    const store = new storeModule.LessonStore();
    try {
      store.insertPendingLesson(lesson({ advice: `General advice about ${LESSON_WORD}.` }));
      store.recordReject('privacy', 'rare_word');
      // Everything the lesson code can return, as text.
      const returned = JSON.stringify([
        store.listByStatus('pending'),
        store.listByStatus('active'),
        store.listByStatus('retired'),
        store.describeColumns(),
        store.countRejects(),
      ]);
      expect(returned).toContain(LESSON_WORD); // control: the search can see lesson text
      expect(returned).not.toContain(CHAT_WORD);
    } finally {
      store.close();
    }

    // The files: the chat word is in the patient files only, the lesson word in lessons.db only.
    memoryModule.getStorage().getDatabase().pragma('wal_checkpoint(TRUNCATE)');
    const bytesOf = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0));
    const lessonFiles = ['lessons.db', 'lessons.db-wal'].map(name => bytesOf(path.join(env.dir, '.data', name)));
    expect(lessonFiles.some(b => b.includes(Buffer.from(LESSON_WORD)))).toBe(true);
    expect(lessonFiles.some(b => b.includes(Buffer.from(CHAT_WORD)))).toBe(false);
    const dataDir = path.join(env.dir, '.data');
    const others = fs.readdirSync(dataDir).filter(name => !name.startsWith('lessons.db'));
    expect(others.length).toBeGreaterThan(0);
    expect(others.some(name => bytesOf(path.join(dataDir, name)).includes(Buffer.from(CHAT_WORD)))).toBe(true); // control
    expect(others.some(name => bytesOf(path.join(dataDir, name)).includes(Buffer.from(LESSON_WORD)))).toBe(false);
  });
});

describe('REVIEW_01 R1-41: the two sides never import each other (section 5, rule 2)', () => {
  it('the walker finds an indirect import, a dynamic import and a require (it can fail)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orthoai-walker-'));
    try {
      const write = (rel: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
      };
      write('app/lib/lessons/a.ts', `import { x } from './helper';\nexport const a = x;`);
      write('app/lib/lessons/helper.ts', `export const x = 1;\nexport const load = () => import('@/app/lib/shared/mid');`);
      write('app/lib/shared/mid.ts', `const m = require('../memory/storage');\nexport default m;`);
      write('app/lib/memory/storage.ts', `export const db = 1;`);
      const reached = reachable(root, [path.join(root, 'app/lib/lessons/a.ts')]);
      expect([...reached].some(file => inside(root, 'app/lib/memory', file))).toBe(true);
      // And a clean tree is clean.
      const clean = reachable(root, [path.join(root, 'app/lib/memory/storage.ts')]);
      expect([...clean].some(file => inside(root, 'app/lib/lessons', file))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('lesson code reaches nothing from the patient store, however indirect', () => {
    const lessonFiles = listSourceFiles(path.join(REPO, LESSON_SIDE));
    expect(lessonFiles.length).toBeGreaterThan(0);
    const reached = reachable(REPO, lessonFiles);
    const bad = [...reached].filter(file => isPatientSide(REPO, file)).map(file => path.relative(REPO, file));
    expect(bad).toEqual([]);
  });

  it('patient-store code reaches nothing from the lesson store, however indirect', () => {
    const files = patientSideFiles(REPO);
    expect(files.length).toBeGreaterThan(20);
    const reached = reachable(REPO, files);
    const bad = [...reached].filter(file => inside(REPO, LESSON_SIDE, file)).map(file => path.relative(REPO, file));
    expect(bad).toEqual([]);
  });
});
