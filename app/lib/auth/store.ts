// R1-52: users, login sessions and sign-in history, in the patient store.

import { createHash, randomBytes, randomUUID } from 'crypto';
import { getStorage, initializeStorage } from '@/app/lib/memory';
import { hashPassword, verifyPassword } from './passwordHash.mjs';
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, type AuthUser, type Role } from './constants';

type UserRow = { id: string; name: string; role: Role; password_hash: string; disabled: number };

const FAILURES_BEFORE_DELAY = 5;
const BASE_DELAY_MS = 15_000;
const MAX_DELAY_MS = 15 * 60_000;

// A real hash to compare against when the user name does not exist, so the answer takes as long.
const DUMMY_HASH = hashPassword('not-a-real-account-password');

function db() {
  return getStorage().getDatabase();
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function toUser(row: Pick<UserRow, 'id' | 'name' | 'role'>): AuthUser {
  return { id: row.id, name: row.name, role: row.role };
}

export function recordAuthEvent(userName: string | null, event: string, ok: boolean): void {
  db()
    .prepare(`INSERT INTO auth_events (user_name, event, ok, at) VALUES (?, ?, ?, ?)`)
    .run(userName, event, ok ? 1 : 0, new Date().toISOString());
}

/** Milliseconds this user name must still wait, or 0. */
export function lockedForMs(userName: string): number {
  const row = db().prepare(`SELECT locked_until FROM auth_failures WHERE user_name = ?`).get(userName) as
    | { locked_until: string | null }
    | undefined;
  if (!row?.locked_until) return 0;
  return Math.max(0, new Date(row.locked_until).getTime() - Date.now());
}

function recordFailure(userName: string): void {
  const row = db().prepare(`SELECT failures FROM auth_failures WHERE user_name = ?`).get(userName) as
    | { failures: number }
    | undefined;
  const failures = (row?.failures ?? 0) + 1;
  const delay =
    failures >= FAILURES_BEFORE_DELAY
      ? Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (failures - FAILURES_BEFORE_DELAY))
      : 0;
  const lockedUntil = delay ? new Date(Date.now() + delay).toISOString() : null;
  db()
    .prepare(
      `INSERT INTO auth_failures (user_name, failures, locked_until) VALUES (?, ?, ?)
       ON CONFLICT(user_name) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until`
    )
    .run(userName, failures, lockedUntil);
}

export type LoginResult =
  | { ok: true; user: AuthUser; token: string; expiresAt: string }
  | { ok: false; status: 401 | 429; error: string; retryAfterSeconds?: number };

export async function login(userName: string, password: string): Promise<LoginResult> {
  await initializeStorage();
  const name = userName.trim();
  const wait = lockedForMs(name);
  if (wait > 0) {
    recordAuthEvent(name, 'login_blocked', false);
    return {
      ok: false,
      status: 429,
      error: 'Too many failed sign-ins. Wait before trying again.',
      retryAfterSeconds: Math.ceil(wait / 1000),
    };
  }
  const row = db().prepare(`SELECT * FROM users WHERE name = ?`).get(name) as UserRow | undefined;
  const passwordOk = verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || row.disabled || !passwordOk) {
    recordFailure(name);
    recordAuthEvent(name, 'login', false);
    return { ok: false, status: 401, error: 'Wrong user name or password.' };
  }
  db().prepare(`DELETE FROM auth_failures WHERE user_name = ?`).run(name);
  recordAuthEvent(row.name, 'login', true);
  return { ok: true, user: toUser(row), ...createSession(row.id) };
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = new Date(now + SESSION_ABSOLUTE_MS).toISOString();
  db()
    .prepare(
      `INSERT INTO auth_sessions (token_hash, user_id, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?)`
    )
    .run(hashToken(token), userId, new Date(now).toISOString(), new Date(now).toISOString(), expiresAt);
  // Old sessions of any user are cleaned as new ones are made.
  db().prepare(`DELETE FROM auth_sessions WHERE expires_at < ?`).run(new Date(now).toISOString());
  return { token, expiresAt };
}

/** The user a session token belongs to, or null if it is unknown, expired, idle too long, or the user is disabled. */
export async function resolveSession(token: string | null): Promise<AuthUser | null> {
  if (!token) return null;
  await initializeStorage();
  const tokenHash = hashToken(token);
  const row = db()
    .prepare(
      `SELECT s.last_seen, s.expires_at, u.id, u.name, u.role, u.disabled
       FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | { last_seen: string; expires_at: string; id: string; name: string; role: Role; disabled: number }
    | undefined;
  if (!row) return null;
  const now = Date.now();
  const expired =
    row.disabled === 1 ||
    new Date(row.expires_at).getTime() <= now ||
    new Date(row.last_seen).getTime() + SESSION_IDLE_MS <= now;
  if (expired) {
    db().prepare(`DELETE FROM auth_sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }
  db().prepare(`UPDATE auth_sessions SET last_seen = ? WHERE token_hash = ?`).run(new Date(now).toISOString(), tokenHash);
  return toUser(row);
}

export async function logout(token: string | null): Promise<void> {
  if (!token) return;
  await initializeStorage();
  db().prepare(`DELETE FROM auth_sessions WHERE token_hash = ?`).run(hashToken(token));
}

// ----- account management (used by scripts/auth and the tests) -----

export function createUser(name: string, role: Role, password: string): AuthUser {
  const id = `user_${randomUUID()}`;
  db()
    .prepare(`INSERT INTO users (id, name, role, password_hash, disabled, created_at) VALUES (?, ?, ?, ?, 0, ?)`)
    .run(id, name.trim(), role, hashPassword(password), new Date().toISOString());
  return { id, name: name.trim(), role };
}

export function setPassword(userId: string, password: string): void {
  db().prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(password), userId);
  deleteUserSessions(userId);
}

export function setDisabled(userId: string, disabled: boolean): void {
  db().prepare(`UPDATE users SET disabled = ? WHERE id = ?`).run(disabled ? 1 : 0, userId);
  if (disabled) deleteUserSessions(userId);
}

export function deleteUserSessions(userId: string): void {
  db().prepare(`DELETE FROM auth_sessions WHERE user_id = ?`).run(userId);
}
