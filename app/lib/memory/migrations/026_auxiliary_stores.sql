-- R02-L2: the strategy, mode and learning stores move into this database. Their rows are copied from
-- the old files by app/lib/memory/storage/legacyStores.ts.

BEGIN;

-- The strategy tables from 002 required a conversation, which the tracker does not record. Rebuilt without
-- that requirement. SQLite cannot change a column in place.
CREATE TABLE strategy_decisions_rebuilt (
  id TEXT PRIMARY KEY,
  conversation_id TEXT,
  message_id TEXT,
  strategy_name TEXT NOT NULL,
  selected_model TEXT NOT NULL,
  reasoning TEXT,
  confidence REAL,
  context_complexity TEXT,
  complexity_score INTEGER,
  decision_time_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

INSERT INTO strategy_decisions_rebuilt
  (id, conversation_id, message_id, strategy_name, selected_model, reasoning, confidence, context_complexity, complexity_score, decision_time_ms, created_at)
SELECT id, conversation_id, message_id, strategy_name, selected_model, reasoning, confidence, context_complexity, complexity_score, decision_time_ms, created_at
FROM strategy_decisions;

CREATE TABLE strategy_outcomes_rebuilt (
  id TEXT PRIMARY KEY,
  decision_id TEXT NOT NULL,
  response_quality REAL,
  user_feedback TEXT CHECK(user_feedback IN ('positive', 'negative', 'neutral')),
  response_time_ms INTEGER,
  tokens_used INTEGER,
  error_occurred BOOLEAN DEFAULT FALSE,
  retry_count INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (decision_id) REFERENCES strategy_decisions_rebuilt(id) ON DELETE CASCADE
);

INSERT INTO strategy_outcomes_rebuilt
  (id, decision_id, response_quality, user_feedback, response_time_ms, tokens_used, error_occurred, retry_count, created_at)
SELECT id, decision_id, response_quality, user_feedback, response_time_ms, tokens_used, error_occurred, retry_count, created_at
FROM strategy_outcomes;

DROP TABLE strategy_outcomes;
DROP TABLE strategy_decisions;
ALTER TABLE strategy_decisions_rebuilt RENAME TO strategy_decisions;
ALTER TABLE strategy_outcomes_rebuilt RENAME TO strategy_outcomes;

CREATE INDEX idx_strategy_decisions_strategy ON strategy_decisions(strategy_name);
CREATE INDEX idx_strategy_decisions_conversation ON strategy_decisions(conversation_id);
CREATE INDEX idx_strategy_outcomes_decision ON strategy_outcomes(decision_id);

-- Was mode_analytics.db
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

-- Was learning_patterns.db
CREATE TABLE IF NOT EXISTS conversation_patterns (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  keywords TEXT NOT NULL,
  complexity INTEGER,
  successful_model TEXT,
  avg_quality REAL DEFAULT 0.8,
  occurrences INTEGER DEFAULT 1,
  last_seen TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_theme ON conversation_patterns(theme);
CREATE INDEX IF NOT EXISTS idx_last_seen ON conversation_patterns(last_seen);

-- user_message is kept for the shape of the table and is always empty (R1-40).
CREATE TABLE IF NOT EXISTS theme_feedback (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  user_message TEXT NOT NULL,
  model_used TEXT NOT NULL,
  quality_score REAL NOT NULL,
  user_feedback TEXT,
  complexity INTEGER,
  created_at TEXT NOT NULL,
  conversation_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_theme_feedback ON theme_feedback(theme);
CREATE INDEX IF NOT EXISTS idx_theme_feedback_conversation ON theme_feedback(conversation_id);

-- Was quality_predictions.db
CREATE TABLE IF NOT EXISTS quality_history (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  complexity INTEGER NOT NULL,
  model TEXT NOT NULL,
  temperature REAL NOT NULL,
  max_tokens INTEGER NOT NULL,
  tools_enabled BOOLEAN NOT NULL,
  quality_score REAL NOT NULL,
  user_feedback TEXT,
  response_time_ms INTEGER,
  tokens_used INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_theme_model ON quality_history(theme, model);
CREATE INDEX IF NOT EXISTS idx_complexity ON quality_history(complexity);
CREATE INDEX IF NOT EXISTS idx_quality ON quality_history(quality_score);

CREATE TABLE IF NOT EXISTS quality_features (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  complexity_bucket INTEGER NOT NULL,
  model TEXT NOT NULL,
  avg_quality REAL NOT NULL,
  sample_count INTEGER NOT NULL,
  success_rate REAL NOT NULL,
  last_updated TEXT NOT NULL,
  UNIQUE(theme, complexity_bucket, model)
);

CREATE INDEX IF NOT EXISTS idx_features ON quality_features(theme, complexity_bucket, model);

-- Was parameter_tuning.db
CREATE TABLE IF NOT EXISTS parameter_profiles (
  id TEXT PRIMARY KEY,
  theme TEXT NOT NULL,
  complexity_bucket INTEGER NOT NULL,
  optimal_temperature REAL NOT NULL,
  optimal_max_tokens INTEGER NOT NULL,
  enable_tools BOOLEAN NOT NULL,
  avg_quality REAL NOT NULL,
  sample_size INTEGER NOT NULL,
  last_updated TEXT NOT NULL,
  UNIQUE(theme, complexity_bucket)
);

CREATE INDEX IF NOT EXISTS idx_theme_complexity ON parameter_profiles(theme, complexity_bucket);

CREATE TABLE IF NOT EXISTS parameter_experiments (
  id TEXT PRIMARY KEY,
  decision_id TEXT NOT NULL,
  theme TEXT NOT NULL,
  complexity INTEGER NOT NULL,
  temperature REAL NOT NULL,
  max_tokens INTEGER NOT NULL,
  tools_enabled BOOLEAN NOT NULL,
  quality_score REAL NOT NULL,
  user_feedback TEXT,
  response_time_ms INTEGER,
  tokens_used INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_experiments_theme ON parameter_experiments(theme);
CREATE INDEX IF NOT EXISTS idx_experiments_decision ON parameter_experiments(decision_id);

-- Which old files have been copied in, so each is copied once.
CREATE TABLE IF NOT EXISTS imported_stores (
  file TEXT PRIMARY KEY,
  imported_at TEXT NOT NULL,
  rows_copied INTEGER NOT NULL
);

COMMIT;
