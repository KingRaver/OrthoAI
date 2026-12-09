// app/lib/strategy/analytics/tracker.ts
import { StrategyDecision, StrategyOutcome, PerformanceMetrics, ModelMetrics } from '../types';
import { assertEncryptedPath } from '@/app/lib/system/dataGuard';
import sqlite3 from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

/**
 * Strategy Analytics
 * Logs decisions and outcomes for performance tracking
 */

const DB_PATH = path.join(process.cwd(), '.data', 'strategy_analytics.db');
const STRATEGY_ANALYTICS_RETENTION_DAYS = 90;

export class StrategyAnalytics {
  private db!: sqlite3.Database; // Using definite assignment assertion

  constructor() {
    this.initDatabase();
  }

  private initDatabase() {
    // Ensure the data directory exists
    const guardedPath = assertEncryptedPath(DB_PATH);
    const dbDir = path.dirname(guardedPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    this.db = sqlite3(guardedPath);
    
    // Create tables (from migration)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS strategy_decisions (
        id TEXT PRIMARY KEY,
        conversation_id TEXT,
        strategy_name TEXT NOT NULL,
        selected_model TEXT NOT NULL,
        reasoning TEXT,
        confidence REAL,
        complexity_score INTEGER,
        decision_time_ms INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS strategy_outcomes (
        id TEXT PRIMARY KEY,
        decision_id TEXT NOT NULL,
        response_quality REAL,
        response_time_ms INTEGER,
        tokens_used INTEGER,
        error_occurred BOOLEAN,
        retry_count INTEGER,
        user_feedback TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (decision_id) REFERENCES strategy_decisions(id)
      );
    `);

    // Always-on cleanup (no toggle)
    void this.cleanupOldData(STRATEGY_ANALYTICS_RETENTION_DAYS);
  }

  async logDecision(decision: StrategyDecision): Promise<string> {
    const stmt = this.db.prepare(`
      INSERT INTO strategy_decisions 
      (id, strategy_name, selected_model, reasoning, confidence, complexity_score, 
       decision_time_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const decisionId = decision.id;
    stmt.run([
      decisionId,
      decision.strategyName,
      decision.selectedModel,
      decision.reasoning,
      decision.confidence,
      decision.complexityScore,
      Date.now() - decision.timestamp.getTime(),
      decision.timestamp.toISOString()
    ]);

    void this.cleanupOldData(STRATEGY_ANALYTICS_RETENTION_DAYS);
    return decisionId;
  }

  async logOutcome(decisionId: string, outcome: StrategyOutcome): Promise<void> {
    const stmt = this.db.prepare(`
      INSERT INTO strategy_outcomes 
      (id, decision_id, response_quality, response_time_ms, tokens_used, 
       error_occurred, retry_count, user_feedback, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run([
      `outcome_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      decisionId,
      outcome.responseQuality ?? null,
      outcome.userFeedback ? null : outcome.responseTime ?? null,
      outcome.userFeedback ? null : outcome.tokensUsed ?? null,
      outcome.errorOccurred ? 1 : 0,
      outcome.retryCount || 0,
      outcome.userFeedback || null,
      new Date().toISOString()
    ]);

    void this.cleanupOldData(STRATEGY_ANALYTICS_RETENTION_DAYS);
  }

  /**
   * R1-18, R1-25: one row per decision. A decision's vote is its latest outcome
   * row that carries feedback; later votes replace earlier ones. Scores come
   * from votes only, so a strategy with no votes has no score.
   */
  async getStrategyPerformance(strategyName: string): Promise<PerformanceMetrics> {
    const row = this.db.prepare(`
      WITH decisions AS (
        SELECT id FROM strategy_decisions WHERE strategy_name = ?
      ),
      votes AS (
        SELECT o.decision_id, o.user_feedback, o.response_quality
        FROM strategy_outcomes o
        WHERE o.user_feedback IN ('positive', 'negative', 'neutral')
          AND o.decision_id IN (SELECT id FROM decisions)
          AND o.rowid = (
            SELECT o2.rowid FROM strategy_outcomes o2
            WHERE o2.decision_id = o.decision_id
              AND o2.user_feedback IN ('positive', 'negative', 'neutral')
            ORDER BY o2.created_at DESC, o2.rowid DESC LIMIT 1
          )
      ),
      answers AS (
        SELECT o.response_time_ms, o.tokens_used
        FROM strategy_outcomes o
        WHERE o.user_feedback IS NULL
          AND o.decision_id IN (SELECT id FROM decisions)
      )
      SELECT
        (SELECT COUNT(*) FROM decisions) AS total_decisions,
        (SELECT COUNT(*) FROM votes) AS vote_count,
        (SELECT AVG(response_quality) FROM votes) AS avg_quality,
        (SELECT AVG(CASE user_feedback WHEN 'positive' THEN 1.0 WHEN 'negative' THEN 0.0 ELSE 0.5 END) FROM votes) AS satisfaction,
        (SELECT AVG(response_time_ms) FROM answers) AS avg_time,
        (SELECT AVG(tokens_used) FROM answers) AS avg_tokens
    `).get(strategyName) as {
      total_decisions: number | null;
      vote_count: number | null;
      avg_quality: number | null;
      satisfaction: number | null;
      avg_time: number | null;
      avg_tokens: number | null;
    };

    const voteCount = row.vote_count ?? 0;

    return {
      strategyName,
      totalDecisions: row.total_decisions ?? 0,
      voteCount,
      // null means "no votes yet": never a made-up default (R1-25).
      successRate: voteCount > 0 ? row.avg_quality : null,
      averageResponseTime: row.avg_time ?? 0,
      averageTokens: row.avg_tokens ?? 0,
      averageQuality: voteCount > 0 ? row.avg_quality : null,
      userSatisfaction: voteCount > 0 ? row.satisfaction : null,
      costEfficiency: 0.85, // Placeholder
      lastUpdated: new Date()
    };
  }

  /**
   * Answer rows (outcomes that are not votes) logged since a time, for the
   * speed figures (R1-23). Older vote rows can carry browser timings and are left out.
   */
  getAnswerOutcomesSince(sinceIso: string): Array<{ created_at: string; response_time_ms: number | null }> {
    return this.db.prepare(`
      SELECT created_at, response_time_ms
      FROM strategy_outcomes
      WHERE user_feedback IS NULL AND created_at >= ?
    `).all(sinceIso) as Array<{ created_at: string; response_time_ms: number | null }>;
  }

  // Detailed feedback breakdown for the dashboard: one count per decision.
  async getFeedbackBreakdown(strategyName: string): Promise<{
    positive: number;
    negative: number;
    neutral: number;
    total: number;
    satisfactionTrend: number[];
  }> {
    const decisions = this.db.prepare(`
      SELECT d.id AS id,
        (
          SELECT o.user_feedback FROM strategy_outcomes o
          WHERE o.decision_id = d.id
            AND o.user_feedback IN ('positive', 'negative', 'neutral')
          ORDER BY o.created_at DESC, o.rowid DESC LIMIT 1
        ) AS vote
      FROM strategy_decisions d
      WHERE d.strategy_name = ?
      ORDER BY d.created_at DESC
    `).all(strategyName) as Array<{ id: string; vote: 'positive' | 'negative' | 'neutral' | null }>;

    const positive = decisions.filter(d => d.vote === 'positive').length;
    const negative = decisions.filter(d => d.vote === 'negative').length;

    const satisfactionTrend = decisions
      .slice(0, 10)
      .map(d => (d.vote === 'positive' ? 1 : d.vote === 'negative' ? 0 : 0.5))
      .reverse();

    return {
      positive,
      negative,
      // Decisions with no vote, or a neutral one.
      neutral: decisions.length - positive - negative,
      total: decisions.length,
      satisfactionTrend
    };
  }

  async getModelPerformance(modelName: string): Promise<ModelMetrics> {
    // Similar implementation...
    return {
      modelName,
      totalUsage: 0,
      successRate: 0.9,
      averageResponseTime: 2500,
      averageTokens: 1200,
      averageQuality: 0.88,
      bestUseCases: ['clinical-consult'],
      worstUseCases: [],
      lastUpdated: new Date()
    };
  }

  async cleanupOldData(days = STRATEGY_ANALYTICS_RETENTION_DAYS): Promise<void> {
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    this.db.exec(`DELETE FROM strategy_outcomes WHERE created_at < '${cutoff}'`);
    this.db.exec(`DELETE FROM strategy_decisions WHERE created_at < '${cutoff}'`);
  }
}
