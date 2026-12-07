-- R1-52: local accounts and login sessions. Accounts are created by the operator
-- with scripts/auth/create-user.mjs; there is no sign-up route.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('clinician', 'reviewer', 'operator')),
  password_hash TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- Only the SHA-256 of the session token is stored, so a copied database gives no usable session.
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

-- Sign-in history. Never holds a password.
CREATE TABLE IF NOT EXISTS auth_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_name TEXT,
  event TEXT NOT NULL,
  ok INTEGER NOT NULL,
  at TEXT NOT NULL
);

-- Failed sign-ins per user name, for the doubling delay.
CREATE TABLE IF NOT EXISTS auth_failures (
  user_name TEXT PRIMARY KEY COLLATE NOCASE,
  failures INTEGER NOT NULL,
  locked_until TEXT
);
