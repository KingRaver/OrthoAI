// @vitest-environment node
//
// REVIEW_02 R02-L2: one database. The five old store files are copied into orthoai.db once, and
// everything shares one connection that closes with the storage.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

const SECRET = 'synthetic-canary-question-about-a-knee';
const OLD_FILES = ['strategy_analytics.db', 'mode_analytics.db', 'learning_patterns.db', 'quality_predictions.db', 'parameter_tuning.db'];
const now = new Date().toISOString();
let env: Review01Env;

/** The old files as the app created them, with some rows. */
function writeOldStores(dir: string) {
  const make = (file: string, sql: string) => {
    const db = new Database(path.join(dir, file));
    db.exec(sql);
    db.close();
  };
  make('strategy_analytics.db', `
    CREATE TABLE strategy_decisions (id TEXT PRIMARY KEY, conversation_id TEXT, strategy_name TEXT NOT NULL, selected_model TEXT NOT NULL,
      reasoning TEXT, confidence REAL, complexity_score INTEGER, decision_time_ms INTEGER, created_at TEXT NOT NULL);
    CREATE TABLE strategy_outcomes (id TEXT PRIMARY KEY, decision_id TEXT NOT NULL, response_quality REAL, response_time_ms INTEGER,
      tokens_used INTEGER, error_occurred BOOLEAN, retry_count INTEGER, user_feedback TEXT, created_at TEXT NOT NULL);
    INSERT INTO strategy_decisions VALUES ('d1', 'a-conversation-since-deleted', 'workflow', 'm', 'r', 0.9, 40, 3, '${now}');
    INSERT INTO strategy_outcomes VALUES ('o1', 'd1', 0.95, NULL, NULL, 0, 0, 'positive', '${now}');
    PRAGMA foreign_keys = OFF;
    INSERT INTO strategy_outcomes VALUES ('orphan', 'no-such-decision', NULL, 5, 5, 0, 0, NULL, '${now}');
  `);
  make('mode_analytics.db', `
    CREATE TABLE mode_interactions (id TEXT PRIMARY KEY, mode TEXT NOT NULL, model_used TEXT, response_quality REAL,
      response_time_ms INTEGER, tokens_used INTEGER, user_feedback TEXT, created_at TEXT NOT NULL);
    INSERT INTO mode_interactions VALUES ('mode_1', 'clinical-consult', 'm', NULL, 900, 10, NULL, '${now}');
  `);
  // Written before R1-38: no conversation_id column, and the question text is still there.
  make('learning_patterns.db', `
    CREATE TABLE theme_feedback (id TEXT PRIMARY KEY, theme TEXT NOT NULL, user_message TEXT NOT NULL, model_used TEXT NOT NULL,
      quality_score REAL NOT NULL, user_feedback TEXT, complexity INTEGER, created_at TEXT NOT NULL);
    INSERT INTO theme_feedback VALUES ('t1', 'imaging-dx', '${SECRET}', 'm', 0.9, 'positive', 50, '${now}');
  `);
  make('quality_predictions.db', `
    CREATE TABLE quality_history (id TEXT PRIMARY KEY, theme TEXT NOT NULL, complexity INTEGER NOT NULL, model TEXT NOT NULL,
      temperature REAL NOT NULL, max_tokens INTEGER NOT NULL, tools_enabled BOOLEAN NOT NULL, quality_score REAL NOT NULL,
      user_feedback TEXT, response_time_ms INTEGER, tokens_used INTEGER, created_at TEXT NOT NULL);
    INSERT INTO quality_history VALUES ('q1', 'rehab-rtp', 30, 'm', 0.3, 100, 0, 0.8, NULL, 1, 1, '${now}');
  `);
  make('parameter_tuning.db', `
    CREATE TABLE parameter_profiles (id TEXT PRIMARY KEY, theme TEXT NOT NULL, complexity_bucket INTEGER NOT NULL,
      optimal_temperature REAL NOT NULL, optimal_max_tokens INTEGER NOT NULL, enable_tools BOOLEAN NOT NULL,
      avg_quality REAL NOT NULL, sample_size INTEGER NOT NULL, last_updated TEXT NOT NULL, UNIQUE(theme, complexity_bucket));
    INSERT INTO parameter_profiles VALUES ('profile_rehab-rtp_5', 'rehab-rtp', 5, 0.3, 100, 0, 0.8, 4, '${now}');
  `);
}

beforeAll(() => {
  env = enterTempApp('orthoai-l2-');
  fs.mkdirSync('.data');
  writeOldStores('.data');
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterAll(async () => {
  (await import('@/app/lib/memory/storage')).closeStorage();
  env.cleanup();
  vi.restoreAllMocks();
});

const rows = (db: Database.Database, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('REVIEW_02 R02-L2: one database', () => {
  it('copies the old rows into orthoai.db, without any question text', async () => {
    const { getAppDatabase } = await import('@/app/lib/memory/storage');
    const db = getAppDatabase();

    expect(rows(db, 'strategy_decisions')).toBe(1);
    expect(rows(db, 'strategy_outcomes')).toBe(1); // the outcome with no decision is not kept
    expect(rows(db, 'mode_interactions')).toBe(1);
    expect(rows(db, 'quality_history')).toBe(1);
    expect(rows(db, 'parameter_profiles')).toBe(1);
    expect(db.prepare('SELECT conversation_id FROM strategy_decisions').get()).toEqual({ conversation_id: null });
    expect(db.prepare('SELECT theme, quality_score, user_message FROM theme_feedback').get())
      .toEqual({ theme: 'imaging-dx', quality_score: 0.9, user_message: '' });
  });

  it('keeps the old files, with the question text blanked', () => {
    for (const file of OLD_FILES) expect(fs.existsSync(path.join('.data', file))).toBe(true);
    for (const file of fs.readdirSync('.data')) {
      expect(fs.readFileSync(path.join('.data', file)).includes(SECRET), file).toBe(false);
    }
    const old = new Database('.data/learning_patterns.db', { readonly: true });
    expect(rows(old, 'theme_feedback')).toBe(1);
    old.close();
  });

  it('the stores read and write those tables over the same connection', async () => {
    const { getAppDatabase, getStorage } = await import('@/app/lib/memory/storage');
    const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
    const { modeAnalytics } = await import('@/app/lib/domain/modeAnalytics');
    const db = getAppDatabase();
    expect(getStorage().getDatabase()).toBe(db);

    const analytics = new StrategyAnalytics();
    expect((await analytics.getStrategyPerformance('workflow')).voteCount).toBe(1);
    // A decision with no conversation, which the old orthoai.db table refused.
    await analytics.logDecision({
      id: 'd2', strategyName: 'workflow', selectedModel: 'm', reasoning: 'r', confidence: 1, complexityScore: 1, timestamp: new Date(),
    } as never);
    expect(rows(db, 'strategy_decisions')).toBe(2);
    expect((await modeAnalytics.getModePerformance('clinical-consult')).totalInteractions).toBe(1);
  });

  it('copies each old file only once', async () => {
    const storage = await import('@/app/lib/memory/storage');
    storage.getAppDatabase().prepare(`DELETE FROM mode_interactions`).run();
    storage.closeStorage();
    expect(rows(storage.getAppDatabase(), 'mode_interactions')).toBe(0);
    expect(rows(storage.getAppDatabase(), 'imported_stores')).toBe(OLD_FILES.length);
  });

  it('closing the storage closes the connection every store uses', async () => {
    const storage = await import('@/app/lib/memory/storage');
    const db = storage.getAppDatabase();
    storage.closeStorage();
    expect(db.open).toBe(false);
  });

  it('creates no database file but orthoai.db', async () => {
    const fresh = enterTempApp('orthoai-l2-fresh-');
    try {
      const storage = await import('@/app/lib/memory/storage');
      const { modeAnalytics } = await import('@/app/lib/domain/modeAnalytics');
      await modeAnalytics.getAllModesPerformance();
      await (await import('@/app/lib/learning/patternRecognition')).patternRecognizer.getThemeAnalytics();
      storage.closeStorage();
      expect(fs.readdirSync('.data').filter(file => file.endsWith('.db'))).toEqual(['orthoai.db']);
    } finally {
      fresh.cleanup();
    }
  });
});
