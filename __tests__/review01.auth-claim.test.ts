// @vitest-environment node
//
// REVIEW_01 R1-52, R1-53: the operator's account script, and the start-up refusal while saved data has no owner.
// The script is run for real (a child process) against a temporary database.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { TEST_PASSWORD, enableRealAuth } from './helpers/auth';

enableRealAuth();

const repoRoot = process.cwd();
const script = path.join(repoRoot, 'scripts/auth/users.mjs');
let env: Review01Env;
let dbFile: string;

function run(args: string[], input = `${TEST_PASSWORD}\n`) {
  return spawnSync('node', [script, ...args], { cwd: env.dir, input, encoding: 'utf8', env: { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'false', MEMORY_DB_PATH: dbFile } });
}

function sql<T = unknown>(query: string, ...params: unknown[]): T[] {
  const db = new Database(dbFile);
  try {
    return db.prepare(query).all(...params) as T[];
  } finally {
    db.close();
  }
}

function exec(query: string, ...params: unknown[]) {
  const db = new Database(dbFile);
  try {
    db.prepare(query).run(...params);
  } finally {
    db.close();
  }
}

beforeAll(async () => {
  env = enterTempApp('orthoai-claim-');
  dbFile = path.join(env.dir, '.data', 'orthoai.db');
  // A database as it was before login: made with the app's own migrations, then filled with unowned rows.
  const memory = await import('@/app/lib/memory');
  await memory.initializeStorage();
  memory.closeStorage();
  exec(`INSERT INTO patient_cases (id, title, created_at, updated_at) VALUES ('case_old', 'Old patient', 'now', 'now')`);
  exec(`INSERT INTO conversations (id, title, created_at, updated_at, total_tokens) VALUES ('conv_old', 'Old chat', 'now', 'now', 0)`);
  exec(`INSERT INTO imaging_studies (id, study_type) VALUES ('study_old', 'x-ray')`);
  exec(`INSERT INTO knowledge_documents (id, title) VALUES ('doc_old', 'An old upload')`);
  exec(`INSERT INTO knowledge_documents (id, title) VALUES ('doc_guideline', 'An installed guideline')`);
  exec(
    `INSERT INTO knowledge_guideline_versions (id, guideline_key, version, title, content_hash, document_id, is_current, created_at) VALUES ('gv1', 'k', '1', 't', 'h', 'doc_guideline', 1, 'now')`
  );
  exec(`INSERT INTO user_profile (id, profile) VALUES ('default', 'role: researcher')`);
  exec(`INSERT INTO user_preferences (key, value, data_type) VALUES ('memory_profile_consent', 'true', 'boolean')`);
});

afterAll(() => env.cleanup());

describe('R1-53: saved data with no owner', () => {
  it('refuses to open the store, and names the fix', async () => {
    const memory = await import('@/app/lib/memory');
    await expect(memory.initializeStorage()).rejects.toThrow(/no owner[\s\S]*--claim-existing/);
    memory.closeStorage();
  });
});

describe('R1-52: the account script', () => {
  it('refuses a short password, a bad role, and claiming for a non-clinician', () => {
    expect(run(['create', 'dr.a', '--role', 'clinician'], 'short\n').status).not.toBe(0);
    expect(run(['create', 'dr.a', '--role', 'wizard']).status).not.toBe(0);
    expect(run(['create', 'rev', '--role', 'reviewer', '--claim-existing']).stderr).toMatch(/must be clinician/);
    expect(sql('SELECT * FROM users')).toEqual([]);
  });

  it('creates a clinician and hands every old row to them, but leaves installed guidelines shared', () => {
    const result = run(['create', 'dr.a', '--role', 'clinician', '--claim-existing']);
    expect(result.status, result.stderr).toBe(0);
    const user = sql<{ id: string; password_hash: string }>(`SELECT id, password_hash FROM users WHERE name = 'dr.a'`)[0];
    expect(user.password_hash.startsWith('scrypt$')).toBe(true);
    expect(JSON.stringify(user)).not.toContain(TEST_PASSWORD);
    expect(sql(`SELECT owner_user_id AS o FROM patient_cases`)).toEqual([{ o: user.id }]);
    expect(sql(`SELECT owner_user_id AS o FROM conversations`)).toEqual([{ o: user.id }]);
    expect(sql(`SELECT owner_user_id AS o FROM imaging_studies`)).toEqual([{ o: user.id }]);
    expect(sql(`SELECT id, owner_user_id AS o FROM knowledge_documents ORDER BY id`)).toEqual([
      { id: 'doc_guideline', o: 'shared' },
      { id: 'doc_old', o: user.id },
    ]);
    // The profile and its consent moved to the user; the old search copy is queued for deletion.
    expect(sql(`SELECT id, embedding_status AS s FROM user_profile`)).toEqual([{ id: user.id, s: 'pending' }]);
    expect(sql(`SELECT key FROM user_preferences`)).toEqual([{ key: `memory_profile_consent:${user.id}` }]);
    expect(sql(`SELECT target FROM pending_chroma_deletions`)).toEqual([{ target: 'profile_default' }]);
  });

  it('lets the store open now, and the new user can sign in', async () => {
    const memory = await import('@/app/lib/memory');
    await memory.initializeStorage();
    const { login } = await import('@/app/lib/auth/store');
    expect((await login('dr.a', TEST_PASSWORD)).ok).toBe(true);
    expect((await login('dr.a', 'not the password 1')).ok).toBe(false);
    memory.closeStorage();
  });

  it('refuses a duplicate, resets a password and ends sessions, disables, and refuses to delete a user who owns data', async () => {
    expect(run(['create', 'dr.a', '--role', 'clinician']).stderr).toMatch(/already exists/);
    const memory = await import('@/app/lib/memory');
    await memory.initializeStorage();
    const { login, resolveSession } = await import('@/app/lib/auth/store');
    const signedIn = await login('dr.a', TEST_PASSWORD);
    expect(signedIn.ok).toBe(true);
    const token = signedIn.ok ? signedIn.token : '';
    memory.closeStorage();

    const reset = run(['reset-password', 'dr.a'], 'a completely new password\n');
    expect(reset.status, reset.stderr).toBe(0);
    await memory.initializeStorage();
    expect(await resolveSession(token)).toBeNull();
    expect((await login('dr.a', TEST_PASSWORD)).ok).toBe(false);
    expect((await login('dr.a', 'a completely new password')).ok).toBe(true);
    memory.closeStorage();

    expect(run(['disable', 'dr.a']).status).toBe(0);
    await memory.initializeStorage();
    expect((await login('dr.a', 'a completely new password')).ok).toBe(false);
    memory.closeStorage();
    expect(run(['enable', 'dr.a']).status).toBe(0);

    const refused = run(['delete', 'dr.a']);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/still owns/);
    expect(run(['create', 'rev', '--role', 'reviewer']).status).toBe(0);
    expect(run(['delete', 'rev']).status).toBe(0);
    expect(run(['list']).stdout).toMatch(/dr\.a\tclinician\tactive/);
  });

  it('gives lessons from patients to the claiming user and leaves benchmark lessons shared', () => {
    // Use a fresh pair of files so this does not depend on the order of the tests above.
    const lessonsFile = path.join(env.dir, '.data', 'lessons-claim.db');
    const lessons = new Database(lessonsFile);
    lessons.exec(`CREATE TABLE lessons (id TEXT PRIMARY KEY, origin TEXT NOT NULL)`);
    lessons.exec(`INSERT INTO lessons VALUES ('p1', 'patients'), ('b1', 'benchmark')`);
    lessons.close();
    const second = path.join(env.dir, '.data', 'second.db');
    const result = spawnSync('node', [script, 'create', 'dr.b', '--role', 'clinician', '--claim-existing', '--db', second, '--lessons-db', lessonsFile], {
      cwd: env.dir,
      input: `${TEST_PASSWORD}\n`,
      env: { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: 'false' },
      encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    const check = new Database(lessonsFile);
    const id = (new Database(second).prepare(`SELECT id FROM users`).get() as { id: string }).id;
    expect(check.prepare(`SELECT id, owner_user_id AS o FROM lessons ORDER BY id`).all()).toEqual([
      { id: 'b1', o: null },
      { id: 'p1', o: id },
    ]);
    check.close();
    expect(fs.existsSync(second)).toBe(true);
  });
});
