// app/lib/domain/modeAnalytics.ts
import { assertEncryptedPath } from '@/app/lib/system/dataGuard';
import sqlite3 from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

/**
 * Mode Analytics
 * Tracks performance of interaction modes (clinical-consult, treatment-decision, surgical-planning, complications-risk, imaging-dx, rehab-rtp, evidence-brief, auto)
 * Separate from strategy analytics - these track the personality/system prompt performance
 *
 * KEY DESIGN:
 * - Mode interactions use IDs with 'mode_' prefix (e.g., mode_1234...)
 * - Stored in separate mode_analytics.db database
 * - Independent of strategy decisions (no foreign key relationships)
 * - Enables voting on ALL responses, even without Strategy enabled
 */

const DB_PATH = path.join(process.cwd(), '.data', 'mode_analytics.db');

export interface ModePerformance {
  mode: string;
  totalInteractions: number;
  /** Votes saved for this mode. Scores below come from votes only (R1-25). */
  voteCount: number;
  averageQuality: number | null; // null = no votes yet
  userSatisfaction: number | null; // null = no votes yet
  successRate: number | null; // null = no votes yet
  feedbackBreakdown: {
    positive: number;
    negative: number;
    neutral: number;
    total: number;
    satisfactionTrend: number[];
  };
}

type ModePerformanceRow = {
  total: number | null;
  vote_count: number | null;
  avg_quality: number | null;
  satisfaction: number | null;
  positive_count: number | null;
  negative_count: number | null;
  neutral_count: number | null;
};

type ModeTrendRow = {
  score: number | null;
};

export class ModeAnalytics {
  private db!: sqlite3.Database;

  constructor() {
    this.initDatabase();
  }

  private initDatabase() {
    const guardedPath = assertEncryptedPath(DB_PATH);
    const dbDir = path.dirname(guardedPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    this.db = sqlite3(guardedPath);

    // Create tables for mode tracking
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS mode_interactions (
        id TEXT PRIMARY KEY,
        mode TEXT NOT NULL,
        model_used TEXT,
        response_quality REAL,
        response_time_ms INTEGER,
        tokens_used INTEGER,
        user_feedback TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mode_interactions_mode ON mode_interactions(mode);
      CREATE INDEX IF NOT EXISTS idx_mode_interactions_created ON mode_interactions(created_at);
    `);
  }

  async logInteraction(params: {
    id: string;
    mode: string;
    modelUsed: string;
    responseQuality?: number;
    responseTime: number;
    tokensUsed: number;
    userFeedback?: 'positive' | 'negative' | 'neutral' | null;
  }): Promise<void> {
    const stmt = this.db.prepare(`
      INSERT INTO mode_interactions
      (id, mode, model_used, response_quality, response_time_ms, tokens_used, user_feedback, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run([
      params.id,
      params.mode,
      params.modelUsed,
      params.responseQuality ?? null,
      params.responseTime,
      params.tokensUsed,
      params.userFeedback || null,
      new Date().toISOString()
    ]);
  }

  async updateMetrics(id: string, responseTime: number, tokensUsed: number): Promise<void> {
    const stmt = this.db.prepare(`
      UPDATE mode_interactions
      SET response_time_ms = ?, tokens_used = ?
      WHERE id = ?
    `);

    stmt.run([responseTime, tokensUsed, id]);
  }

  /**
   * Save a vote on a mode interaction.
   * R1-21: if the record does not exist and the mode is known, create it from the
   * mode and model sent with the vote, so the vote is not lost.
   * Returns whether the vote was saved and whether a record had to be created.
   */
  async updateFeedback(
    id: string,
    feedback: 'positive' | 'negative' | 'neutral',
    context?: { mode?: string | null; modelUsed?: string | null }
  ): Promise<{ saved: boolean; created: boolean }> {
    const qualityScore = feedback === 'positive' ? 0.95 : feedback === 'negative' ? 0.3 : 0.7;

    const result = this.db.prepare(`
      UPDATE mode_interactions
      SET user_feedback = ?, response_quality = ?
      WHERE id = ?
    `).run([feedback, qualityScore, id]);

    if (result.changes > 0) {
      return { saved: true, created: false };
    }

    if (!context?.mode) {
      return { saved: false, created: false };
    }

    this.db.prepare(`
      INSERT INTO mode_interactions
      (id, mode, model_used, response_quality, response_time_ms, tokens_used, user_feedback, created_at)
      VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)
    `).run([
      id,
      context.mode,
      context.modelUsed || null,
      qualityScore,
      feedback,
      new Date().toISOString()
    ]);
    return { saved: true, created: true };
  }

  /**
   * R1-20, R1-25: real zeros are kept, and scores come from voted interactions
   * only. A mode with no votes has no score (null), not a made-up default.
   */
  async getModePerformance(mode: string): Promise<ModePerformance> {
    const stmt = this.db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN user_feedback IS NOT NULL THEN 1 ELSE 0 END) as vote_count,
        AVG(CASE WHEN user_feedback IS NOT NULL THEN response_quality END) as avg_quality,
        AVG(CASE WHEN user_feedback = 'positive' THEN 1
                 WHEN user_feedback = 'negative' THEN 0
                 WHEN user_feedback = 'neutral' THEN 0.5 END) as satisfaction,
        SUM(CASE WHEN user_feedback = 'positive' THEN 1 ELSE 0 END) as positive_count,
        SUM(CASE WHEN user_feedback = 'negative' THEN 1 ELSE 0 END) as negative_count,
        SUM(CASE WHEN user_feedback IS NULL OR user_feedback = 'neutral' THEN 1 ELSE 0 END) as neutral_count
      FROM mode_interactions
      WHERE mode = ?
    `);

    const row = stmt.get(mode) as ModePerformanceRow;

    // Get trend over last 10 interactions
    const trendStmt = this.db.prepare(`
      SELECT
        CASE WHEN user_feedback = 'positive' THEN 1
             WHEN user_feedback = 'negative' THEN 0
             ELSE 0.5 END as score
      FROM mode_interactions
      WHERE mode = ?
      ORDER BY created_at DESC
      LIMIT 10
    `);

    const trendRows = trendStmt.all(mode) as ModeTrendRow[];
    const satisfactionTrend = trendRows.map(r => r.score ?? 0.5).reverse();

    const voteCount = row.vote_count ?? 0;

    return {
      mode,
      totalInteractions: row.total ?? 0,
      voteCount,
      averageQuality: voteCount > 0 ? row.avg_quality : null,
      userSatisfaction: voteCount > 0 ? row.satisfaction : null,
      successRate: voteCount > 0 ? row.avg_quality : null,
      feedbackBreakdown: {
        positive: row.positive_count ?? 0,
        negative: row.negative_count ?? 0,
        neutral: row.neutral_count ?? 0,
        total: row.total ?? 0,
        satisfactionTrend
      }
    };
  }

  async getAllModesPerformance(): Promise<ModePerformance[]> {
    const modes = [
      'auto',
      'clinical-consult',
      'treatment-decision',
      'surgical-planning',
      'complications-risk',
      'imaging-dx',
      'rehab-rtp',
      'evidence-brief'
    ];
    return Promise.all(modes.map(mode => this.getModePerformance(mode)));
  }

  /**
   * Answers a "not helpful" vote flagged for review (R1-45, D16). The flag is read back from the stored vote and carries no
   * text: the interaction's id, mode, model and time. A flag changes no setting and is not a lesson.
   */
  listFlaggedAnswers(limit = 50): Array<{ id: string; mode: string; modelUsed: string | null; createdAt: string }> {
    return (
      this.db
        .prepare(`SELECT id, mode, model_used, created_at FROM mode_interactions WHERE user_feedback = 'negative' ORDER BY created_at DESC LIMIT ?`)
        .all(Math.max(1, Math.min(200, limit))) as Array<{ id: string; mode: string; model_used: string | null; created_at: string }>
    ).map(row => ({ id: row.id, mode: row.mode, modelUsed: row.model_used, createdAt: row.created_at }));
  }
}

// Singleton instance
export const modeAnalytics = new ModeAnalytics();
