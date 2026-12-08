/**
 * Lesson store (R1-41). A separate database file, `.data/lessons.db`, that holds general lessons and nothing
 * about any patient (specs/PRIVATE_LEARNING.md section 5).
 *
 * Rules that this file keeps:
 * 1. No table here has a column that can hold a patient ID, a conversation ID or message text, and the insert
 *    function refuses any field that is not in the fixed list.
 * 2. This folder imports nothing from the patient store (memory, cases, clinical, patternRecognition, knowledge).
 *    ESLint refuses such imports and `__tests__/review01.lesson-store.test.ts` walks every import, direct or
 *    indirect, in both directions. Anything that needs patient-side facts (for example whether a published source
 *    exists) is passed in by the caller.
 * 3. The link from a lesson to its source patients lives in the patient store (`lesson_sources`, R1-47), never here.
 *
 * The format rules (which words, which vocabulary, the privacy check) come in R1-42 and R1-43. This file is the
 * place the finished lessons live, and a last guard against anything else being stored.
 */

import { assertEncryptedPath } from '@/app/lib/system/dataGuard';
import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { LESSON_LIMITS } from '@/app/lib/learning/limits';
import type { DriftOutcome } from './drift';

export type LessonKind = 'clinical' | 'operator-rule';
export type LessonStatus = 'pending' | 'active' | 'retired';
/** Where a lesson came from: patients' corrections, made-up benchmark cases only (D22), or the operator's own rule (Q36). */
export type LessonOrigin = 'patients' | 'benchmark' | 'operator';
export type LessonActor = 'operator' | 'schedule' | 'system';

/** The only fields a lesson has (section 6). Anything else is refused. */
export interface NewLesson {
  kind: LessonKind;
  bodyArea: string;
  subspecialty: string;
  situation: string;
  advice: string;
  reason: string;
  /** Ids of published records the lesson rests on (1 to 3; none only for `operator-rule`). */
  sources: string[];
  /** Default `patients`. */
  origin?: LessonOrigin;
}

export interface StoredLesson extends NewLesson {
  id: string;
  origin: LessonOrigin;
  /**
   * R1-53, D19: the user whose patients support the lesson. Only that user's chats receive it.
   * Empty for a benchmark or operator lesson, which applies to everyone. A user id is not a patient id.
   */
  ownerUserId?: string | null;
  replacesId?: string | null;
  status: LessonStatus;
  createdAt: string;
  updatedAt: string;
}

const NEW_LESSON_KEYS: ReadonlySet<string> = new Set([
  'kind',
  'bodyArea',
  'subspecialty',
  'situation',
  'advice',
  'reason',
  'sources',
  'origin',
]);

export interface StoredRecipe {
  version: number;
  template: string;
  weights: Record<string, number>;
  status: 'pending' | 'active' | 'retired';
  source: 'seed' | 'loop' | 'operator';
  createdAt: string;
}

export class LessonStoreRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LessonStoreRefusal';
  }
}

/** Where the file is. `LESSONS_DB_PATH` is for tests; the default is next to the other databases. */
export function lessonDbPath(): string {
  return process.env.LESSONS_DB_PATH || path.join(process.cwd(), '.data', 'lessons.db');
}

// The same numbers the code checks, written into the table as well, so a direct write cannot get around them.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS lessons (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'retired')),
    kind TEXT NOT NULL CHECK (kind IN ('clinical', 'operator-rule')),
    origin TEXT NOT NULL DEFAULT 'patients' CHECK (origin IN ('patients', 'benchmark', 'operator')),
    body_area TEXT NOT NULL CHECK (length(body_area) BETWEEN 1 AND 40),
    subspecialty TEXT NOT NULL CHECK (length(subspecialty) BETWEEN 1 AND 60),
    situation TEXT NOT NULL CHECK (length(situation) BETWEEN 1 AND ${LESSON_LIMITS.situationMax}),
    advice TEXT NOT NULL CHECK (length(advice) BETWEEN 1 AND ${LESSON_LIMITS.adviceMax}),
    reason TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND ${LESSON_LIMITS.reasonMax}),
    sources TEXT NOT NULL CHECK (json_valid(sources) AND json_array_length(sources) <= ${LESSON_LIMITS.sourcesMax}),
    owner_user_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lessons_status ON lessons(status);

  -- One row per check run on a lesson. Short codes only, never lesson or chat text.
  CREATE TABLE IF NOT EXISTS lesson_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    check_name TEXT NOT NULL CHECK (length(check_name) BETWEEN 1 AND 40),
    passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
    detail_code TEXT CHECK (detail_code IS NULL OR length(detail_code) <= 60),
    created_at TEXT NOT NULL
  );

  -- Every change to a lesson, who made it and why, as a short code.
  CREATE TABLE IF NOT EXISTS lesson_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 40),
    actor TEXT NOT NULL CHECK (actor IN ('operator', 'schedule', 'system')),
    reason_code TEXT CHECK (reason_code IS NULL OR length(reason_code) <= 60),
    created_at TEXT NOT NULL
  );

  -- Each time the normaliser (layer 2) changes a reply, its step name is logged, so a model that starts to depend on it shows.
  CREATE TABLE IF NOT EXISTS lesson_normalizer_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    step TEXT NOT NULL CHECK (length(step) BETWEEN 1 AND 40),
    created_at TEXT NOT NULL
  );

  -- The writing recipe (R1-48, section 8.2): versioned data. The drafting template is at most 2,000 characters.
  CREATE TABLE IF NOT EXISTS recipes (
    version INTEGER PRIMARY KEY AUTOINCREMENT,
    template TEXT NOT NULL CHECK (length(template) BETWEEN 1 AND 2000),
    weights TEXT NOT NULL CHECK (json_valid(weights)),
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'retired')),
    source TEXT NOT NULL CHECK (source IN ('seed', 'loop', 'operator')),
    created_at TEXT NOT NULL
  );

  -- Each run of a recipe on the hidden cases. At most 10 a week, because each run leaks a little about the hidden set.
  CREATE TABLE IF NOT EXISTS recipe_hidden_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS loop_state (
    key TEXT PRIMARY KEY CHECK (length(key) <= 40),
    value TEXT NOT NULL CHECK (length(value) <= 40)
  );

  -- One row per scheduled or manual run of the loop: counts and a short reason it stopped, no text.
  CREATE TABLE IF NOT EXISTS lesson_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    topics INTEGER NOT NULL DEFAULT 0,
    drafted INTEGER NOT NULL DEFAULT 0,
    accepted INTEGER NOT NULL DEFAULT 0,
    rejected INTEGER NOT NULL DEFAULT 0,
    stopped_reason TEXT CHECK (stopped_reason IS NULL OR length(stopped_reason) <= 60)
  );

  -- The last good benchmark means for the drift guard (D23): one row per good result, per model. Numbers only.
  CREATE TABLE IF NOT EXISTS drift_baselines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    model TEXT NOT NULL CHECK (length(model) BETWEEN 1 AND 80),
    means TEXT NOT NULL CHECK (json_valid(means)),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS lesson_drift_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    result TEXT NOT NULL CHECK (json_valid(result)),
    created_at TEXT NOT NULL
  );

  -- A draft that failed a check is kept as a one-line reason and nothing else (section 6).
  CREATE TABLE IF NOT EXISTS lesson_rejects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    layer TEXT NOT NULL CHECK (length(layer) BETWEEN 1 AND 40),
    reason_code TEXT NOT NULL CHECK (length(reason_code) BETWEEN 1 AND 60),
    created_at TEXT NOT NULL
  );
`;

export const REQUIRED_LESSON_CHECKS = ['format', 'sources', 'privacy', 'test_check'] as const;

export class LessonStore {
  private readonly db: Database.Database;

  constructor(filePath: string = lessonDbPath()) {
    filePath = assertEncryptedPath(filePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new Database(filePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.exec(SCHEMA);
    // A file made before `origin` existed gets the column, defaulting to patients (the strict reading).
    const columns = this.db.prepare(`PRAGMA table_info(lessons)`).all() as Array<{ name: string }>;
    if (!columns.some(column => column.name === 'origin')) {
      this.db.exec(`ALTER TABLE lessons ADD COLUMN origin TEXT NOT NULL DEFAULT 'patients' CHECK (origin IN ('patients', 'benchmark', 'operator'))`);
    }
    const checkColumns = this.db.prepare('PRAGMA table_info(lesson_checks)').all() as Array<{ name: string }>;
    if (!checkColumns.some(column => column.name === 'version')) this.db.exec('ALTER TABLE lesson_checks ADD COLUMN version TEXT');
    if (!columns.some(column => column.name === 'replaces_id')) this.db.exec('ALTER TABLE lessons ADD COLUMN replaces_id TEXT REFERENCES lessons(id)');
    // R1-53: a file made before login gets the owner column, empty (shared) until the operator claims it.
    if (!columns.some(column => column.name === 'owner_user_id')) {
      this.db.exec(`ALTER TABLE lessons ADD COLUMN owner_user_id TEXT`);
    }
  }

  /** Checks are bound to immutable content, not a timestamp or a previous version's verdicts. */
  lessonVersion(id: string): string {
    const lesson = this.getLesson(id);
    if (!lesson) throw new LessonStoreRefusal('There is no such lesson.');
    const { kind, origin, bodyArea, subspecialty, situation, advice, reason, sources } = lesson;
    return createHash('sha256').update(JSON.stringify({ id, kind, origin, bodyArea, subspecialty, situation, advice, reason, sources })).digest('hex');
  }

  assertChecksComplete(id: string): void {
    const version = this.lessonVersion(id);
    const checks = this.listChecks(id);
    if (checks.some(check => check.version === version && !check.passed && check.detailCode !== 'running')) {
      throw new LessonStoreRefusal('This lesson failed a check and cannot be approved. Create a checked replacement.');
    }
    for (const name of REQUIRED_LESSON_CHECKS) {
      const check = checks.filter(check => check.checkName === name).at(-1);
      const reason = !check ? 'missing' : check.version !== version ? 'stale' : check.detailCode === 'running' ? 'running' : !check.passed ? 'failed' : null;
      if (reason) throw new LessonStoreRefusal(`This lesson cannot be approved: ${name} check is ${reason}.`);
    }
  }

  /** A replacement stays pending until activation atomically retires its predecessor. */
  setReplacement(id: string, oldId: string): void {
    this.db.prepare('UPDATE lessons SET replaces_id = ? WHERE id = ? AND status = ?').run(oldId, id, 'pending');
  }

  /** R1-53, D19: tie a patient-origin lesson to the one user whose patients support it. */
  setOwner(lessonId: string, ownerUserId: string | null): void {
    this.db.prepare(`UPDATE lessons SET owner_user_id = ? WHERE id = ?`).run(ownerUserId, lessonId);
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(work: () => T): T {
    return this.db.transaction(work).immediate();
  }

  /**
   * Save a draft that has passed the format and privacy checks, as `pending`. Refuses any field that is not
   * part of a lesson (a patient ID, a message, a chat text) before the database is touched.
   */
  insertPendingLesson(input: NewLesson, now: Date = new Date()): string {
    const extra = Object.keys(input as unknown as Record<string, unknown>).filter(key => !NEW_LESSON_KEYS.has(key));
    if (extra.length > 0) {
      // The names are in the message, never the values: a value could be the text that must not be kept.
      throw new LessonStoreRefusal(`A lesson has no field named ${extra.join(', ')}.`);
    }
    if (!Array.isArray(input.sources) || input.sources.some(source => typeof source !== 'string')) {
      throw new LessonStoreRefusal('Sources must be a list of published record ids.');
    }

    const id = `lesson_${randomUUID()}`;
    const stamp = now.toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO lessons (id, status, kind, origin, body_area, subspecialty, situation, advice, reason, sources, created_at, updated_at)
           VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.kind,
          input.origin ?? 'patients',
          input.bodyArea,
          input.subspecialty,
          input.situation,
          input.advice,
          input.reason,
          JSON.stringify(input.sources),
          stamp,
          stamp
        );
    } catch (error) {
      // A table rule refused it (too long, empty, unknown kind). Say which kind of problem, not what was written.
      const reason = error instanceof Error ? error.message.split(':')[0] : 'unknown';
      throw new LessonStoreRefusal(`The lesson store refused this lesson (${reason}).`);
    }
    this.db
      .prepare(`INSERT INTO lesson_audit (lesson_id, action, actor, reason_code, created_at) VALUES (?, 'created', 'system', NULL, ?)`)
      .run(id, stamp);
    return id;
  }

  /** What the chat code may read (R1-46 adds the selection and the size limits). */
  listActiveLessons(): StoredLesson[] {
    return this.listByStatus('active');
  }

  listByStatus(status: LessonStatus): StoredLesson[] {
    const rows = this.db
      .prepare(`SELECT * FROM lessons WHERE status = ? ORDER BY created_at, id`)
      .all(status) as Array<Record<string, string>>;
    return rows.map(row => ({
      id: row.id,
      status: row.status as LessonStatus,
      kind: row.kind as LessonKind,
      origin: row.origin as LessonOrigin,
      bodyArea: row.body_area,
      subspecialty: row.subspecialty,
      situation: row.situation,
      advice: row.advice,
      reason: row.reason,
      sources: JSON.parse(row.sources) as string[],
      ownerUserId: row.owner_user_id ?? null,
      replacesId: row.replaces_id ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  getLesson(id: string): StoredLesson | null {
    const rows = (['pending', 'active', 'retired'] as const).flatMap(status => this.listByStatus(status));
    return rows.find(lesson => lesson.id === id) ?? null;
  }

  assertActivatable(lesson: StoredLesson): void {
    this.assertChecksComplete(lesson.id);
    const previous = lesson.replacesId ? this.getLesson(lesson.replacesId) : null;
    if (lesson.replacesId && (!previous || previous.status === 'retired')) {
      throw new LessonStoreRefusal('This replacement cannot be approved: its predecessor was retired.');
    }
    if (this.listActiveLessons().length - (previous?.status === 'active' ? 1 : 0) >= LESSON_LIMITS.activeMax) {
      throw new LessonStoreRefusal(`There are already ${LESSON_LIMITS.activeMax} active lessons.`);
    }
  }

  /**
   * Move a lesson between states and write the audit row, in one step. Allowed: pending to active or retired (approve or
   * reject), active to retired (undo, forgetting, drift), retired to pending (checked again). Anything else, an unknown
   * lesson, or an activation past the 50-lesson ceiling, is refused.
   */
  setStatus(id: string, to: LessonStatus, actor: LessonActor, reasonCode: string, now: Date = new Date()): void {
    const lesson = this.getLesson(id);
    if (!lesson) throw new LessonStoreRefusal('There is no such lesson.');
    const allowed: Record<LessonStatus, LessonStatus[]> = { pending: ['active', 'retired'], active: ['retired'], retired: ['pending'] };
    if (!allowed[lesson.status].includes(to)) throw new LessonStoreRefusal(`A ${lesson.status} lesson cannot become ${to}.`);
    if (to === 'active') this.assertActivatable(lesson);
    const previous = lesson.replacesId ? this.getLesson(lesson.replacesId) : null;
    const stamp = now.toISOString();
    const tx = this.db.transaction(() => {
      if (to === 'active' && previous) this.setStatus(previous.id, 'retired', actor, 'replaced_by_edit', now);
      this.db.prepare(`UPDATE lessons SET status = ?, updated_at = ? WHERE id = ?`).run(to, stamp, id);
      this.db
        .prepare(`INSERT INTO lesson_audit (lesson_id, action, actor, reason_code, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(id, `${lesson.status}_to_${to}`, actor, reasonCode.slice(0, 60), stamp);
    });
    tx();
  }

  /** Save one check result for a lesson (a short code, never text). */
  recordCheck(lessonId: string, checkName: string, passed: boolean, detailCode: string | null, now: Date = new Date(), version: string = this.lessonVersion(lessonId)): void {
    this.db
      .prepare(`INSERT INTO lesson_checks (lesson_id, check_name, passed, detail_code, created_at, version) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(lessonId, checkName, passed ? 1 : 0, detailCode, now.toISOString(), version);
  }

  listChecks(lessonId: string): Array<{ checkName: string; passed: boolean; detailCode: string | null; version: string | null }> {
    return (
      this.db.prepare(`SELECT check_name, passed, detail_code, version FROM lesson_checks WHERE lesson_id = ? ORDER BY id`).all(lessonId) as Array<{
        version: string | null;
        check_name: string;
        passed: number;
        detail_code: string | null;
      }>
    ).map(row => ({ checkName: row.check_name, passed: row.passed === 1, detailCode: row.detail_code, version: row.version }));
  }

  listAudit(lessonId: string): Array<{ action: string; actor: string; reasonCode: string | null }> {
    return (
      this.db.prepare(`SELECT action, actor, reason_code FROM lesson_audit WHERE lesson_id = ? ORDER BY id`).all(lessonId) as Array<{
        action: string;
        actor: string;
        reason_code: string | null;
      }>
    ).map(row => ({ action: row.action, actor: row.actor, reasonCode: row.reason_code }));
  }

  // ---- the writing recipe, the hidden-case counter, loop state and run records (R1-48) ----

  insertRecipe(template: string, weights: Record<string, number>, source: 'seed' | 'loop' | 'operator', status: 'pending' | 'active', now: Date = new Date()): number {
    try {
      const result = this.db
        .prepare(`INSERT INTO recipes (template, weights, status, source, created_at) VALUES (?, ?, ?, ?, ?)`)
        .run(template, JSON.stringify(weights), status, source, now.toISOString());
      return Number(result.lastInsertRowid);
    } catch {
      throw new LessonStoreRefusal('The lesson store refused this recipe.');
    }
  }

  private mapRecipe(row: Record<string, string | number>): StoredRecipe {
    return {
      version: Number(row.version),
      template: String(row.template),
      weights: JSON.parse(String(row.weights)) as Record<string, number>,
      status: row.status as StoredRecipe['status'],
      source: row.source as StoredRecipe['source'],
      createdAt: String(row.created_at),
    };
  }

  listRecipes(status?: StoredRecipe['status']): StoredRecipe[] {
    const rows = (status
      ? this.db.prepare(`SELECT * FROM recipes WHERE status = ? ORDER BY version`).all(status)
      : this.db.prepare(`SELECT * FROM recipes ORDER BY version`).all()) as Array<Record<string, string | number>>;
    return rows.map(row => this.mapRecipe(row));
  }

  activeRecipe(): StoredRecipe | null {
    return this.listRecipes('active').at(-1) ?? null;
  }

  /** Make one recipe the active one; the others that were active are retired (so the last good version is kept, not erased). */
  setRecipeStatus(version: number, status: StoredRecipe['status']): void {
    const tx = this.db.transaction(() => {
      if (status === 'active') this.db.prepare(`UPDATE recipes SET status = 'retired' WHERE status = 'active'`).run();
      this.db.prepare(`UPDATE recipes SET status = ? WHERE version = ?`).run(status, version);
    });
    tx();
  }

  countRecipesSince(source: StoredRecipe['source'], since: Date): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM recipes WHERE source = ? AND created_at >= ?`).get(source, since.toISOString()) as { n: number }).n;
  }

  recordHiddenRun(now: Date = new Date()): void {
    this.db.prepare(`INSERT INTO recipe_hidden_runs (created_at) VALUES (?)`).run(now.toISOString());
  }

  hiddenRunsSince(since: Date): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM recipe_hidden_runs WHERE created_at >= ?`).get(since.toISOString()) as { n: number }).n;
  }

  saveBaseline(model: string, means: Record<string, number>, now: Date = new Date()): void {
    this.db.prepare(`INSERT INTO drift_baselines (model, means, created_at) VALUES (?, ?, ?)`).run(model, JSON.stringify(means), now.toISOString());
  }

  /** The very first good result for a model: the anchor for the total fall the drift guard allows. */
  firstBaseline(model: string): Record<string, number> | null {
    const row = this.db.prepare(`SELECT means FROM drift_baselines WHERE model = ? ORDER BY id ASC LIMIT 1`).get(model) as { means: string } | undefined;
    return row ? (JSON.parse(row.means) as Record<string, number>) : null;
  }

  lastBaseline(model: string): Record<string, number> | null {
    const row = this.db.prepare(`SELECT means FROM drift_baselines WHERE model = ? ORDER BY id DESC LIMIT 1`).get(model) as { means: string } | undefined;
    return row ? (JSON.parse(row.means) as Record<string, number>) : null;
  }

  recordDriftCheck(lessonId: string, result: DriftOutcome, now: Date): void {
    this.db.prepare(`INSERT INTO lesson_drift_checks (lesson_id, result, created_at) VALUES (?, ?, ?)`)
      .run(lessonId, JSON.stringify(result), now.toISOString());
  }

  listDriftChecks(lessonId: string): Array<DriftOutcome & { createdAt: string }> {
    const rows = this.db.prepare(`SELECT result, created_at FROM lesson_drift_checks WHERE lesson_id = ? ORDER BY id`).all(lessonId) as Array<{ result: string; created_at: string }>;
    return rows.map(row => ({ ...JSON.parse(row.result) as DriftOutcome, createdAt: row.created_at }));
  }

  getState(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM loop_state WHERE key = ?`).get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setState(key: string, value: string): void {
    this.db.prepare(`INSERT INTO loop_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
  }

  startRun(now: Date = new Date()): number {
    return Number(this.db.prepare(`INSERT INTO lesson_runs (started_at) VALUES (?)`).run(now.toISOString()).lastInsertRowid);
  }

  finishRun(id: number, counts: { topics: number; drafted: number; accepted: number; rejected: number; stoppedReason: string | null }, now: Date = new Date()): void {
    this.db
      .prepare(`UPDATE lesson_runs SET finished_at = ?, topics = ?, drafted = ?, accepted = ?, rejected = ?, stopped_reason = ? WHERE id = ?`)
      .run(now.toISOString(), counts.topics, counts.drafted, counts.accepted, counts.rejected, counts.stoppedReason, id);
  }

  lastRunStart(): Date | null {
    const row = this.db.prepare(`SELECT started_at FROM lesson_runs ORDER BY id DESC LIMIT 1`).get() as { started_at: string } | undefined;
    return row ? new Date(row.started_at) : null;
  }

  listRuns(): Array<{ id: number; topics: number; drafted: number; accepted: number; rejected: number; stoppedReason: string | null }> {
    return (
      this.db.prepare(`SELECT id, topics, drafted, accepted, rejected, stopped_reason FROM lesson_runs ORDER BY id`).all() as Array<{
        id: number; topics: number; drafted: number; accepted: number; rejected: number; stopped_reason: string | null;
      }>
    ).map(row => ({ id: row.id, topics: row.topics, drafted: row.drafted, accepted: row.accepted, rejected: row.rejected, stoppedReason: row.stopped_reason }));
  }

  /** Retire the oldest pending drafts beyond `keep`, with a record. Returns how many were dropped. */
  dropOldestPending(keep: number, now: Date = new Date()): number {
    const pending = this.listByStatus('pending');
    const drop = pending.slice(0, Math.max(0, pending.length - keep));
    for (const lesson of drop) this.setStatus(lesson.id, 'retired', 'system', 'dropped_pending_cap', now);
    return drop.length;
  }

  /** Record that a draft failed a check: the layer and a short code, never the draft. */
  recordReject(layer: string, reasonCode: string, now: Date = new Date()): void {
    this.db
      .prepare(`INSERT INTO lesson_rejects (layer, reason_code, created_at) VALUES (?, ?, ?)`)
      .run(layer, reasonCode, now.toISOString());
  }

  /** Log that a named normaliser step changed a reply. */
  recordNormalizerStep(step: string, now: Date = new Date()): void {
    this.db.prepare(`INSERT INTO lesson_normalizer_log (step, created_at) VALUES (?, ?)`).run(step, now.toISOString());
  }

  countNormalizerSteps(step: string): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM lesson_normalizer_log WHERE step = ?`).get(step) as { n: number }).n;
  }

  /** The one-line reasons kept for refused drafts, newest last. Layer and code only. */
  listRejects(): Array<{ layer: string; reasonCode: string }> {
    return (
      this.db.prepare(`SELECT layer, reason_code FROM lesson_rejects ORDER BY id`).all() as Array<{ layer: string; reason_code: string }>
    ).map(row => ({ layer: row.layer, reasonCode: row.reason_code }));
  }

  countRejects(): number {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM lesson_rejects`).get() as { n: number }).n;
  }

  /** For tests and the approval screen: every column in the file, so nothing unexpected can hide in it. */
  describeColumns(): Array<{ table: string; column: string }> {
    const tables = this.db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    return tables.flatMap(({ name }) =>
      (this.db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>).map(column => ({
        table: name,
        column: column.name,
      }))
    );
  }
}
