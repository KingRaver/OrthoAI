#!/usr/bin/env node
// R1-52, R1-53: account management, run by the operator in a terminal on this computer.
// There is no sign-up route and no admin screen: this script is the only way to make or change a user.
//
//   npm run auth:users -- create <name> --role clinician|reviewer|operator [--claim-existing]
//   npm run auth:users -- reset-password <name>
//   npm run auth:users -- disable <name>      (ends the user's sessions)
//   npm run auth:users -- enable <name>
//   npm run auth:users -- delete <name>       (refused while the user still owns patients, chats, studies or documents)
//   npm run auth:users -- list
//
// The password is typed twice without being shown. It is never read from the command line or the environment;
// when the input is not a terminal (a pipe, a test) the first line of standard input is the password.
// Options: --db <file> (default: MEMORY_DB_PATH or .data/orthoai.db), --lessons-db <file> (default: LESSONS_DB_PATH or .data/lessons.db)

import { assertEncryptedPath } from '../../app/lib/system/encryptedPaths.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../../app/lib/auth/passwordHash.mjs';

const ROLES = ['clinician', 'reviewer', 'operator'];
const OWNED_TABLES = ['patient_cases', 'conversations', 'imaging_studies', 'knowledge_documents'];

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--claim-existing') flags.claimExisting = true;
    else if (arg === '--role') flags.role = argv[++i];
    else if (arg === '--db') flags.db = argv[++i];
    else if (arg === '--lessons-db') flags.lessonsDb = argv[++i];
    else if (arg.startsWith('--')) fail(`Unknown option ${arg}`);
    else positional.push(arg);
  }
  return { positional, flags };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Apply any migration the database has not had yet, the way the app does at start-up. */
function migrate(db) {
  const dir = path.join(process.cwd(), 'app/lib/memory/migrations');
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const applied = new Set(db.prepare(`SELECT name FROM schema_migrations`).all().map(row => row.name));
  const files = fs.readdirSync(dir).filter(file => file.endsWith('.sql')).sort((a, b) => (a === 'init.sql' ? -1 : b === 'init.sql' ? 1 : a.localeCompare(b)));
  for (const file of files.filter(file => !applied.has(file))) {
    db.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
    db.prepare(`INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)`).run(file, new Date().toISOString());
    console.log(`Applied migration ${file}`);
  }
}

async function readHidden(label) {
  if (!process.stdin.isTTY) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8').split('\n')[0].replace(/\r$/, '');
  }
  return new Promise(resolve => {
    process.stdout.write(label);
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const onData = char => {
      for (const c of char) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (c === '\u0003') process.exit(130);
        if (c === '\u007f') value = value.slice(0, -1);
        else value += c;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function askNewPassword() {
  const first = await readHidden('New password: ');
  if (first.length < MIN_PASSWORD_LENGTH) fail(`The password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  if (process.stdin.isTTY) {
    const second = await readHidden('Type it again: ');
    if (first !== second) fail('The two passwords differ. Nothing was changed.');
  }
  return first;
}

function findUser(db, name) {
  const user = db.prepare(`SELECT * FROM users WHERE name = ?`).get(name);
  if (!user) fail(`No user named ${name}.`);
  return user;
}

/** Give everything saved before login to one user (R1-53). */
function claimExisting(db, userId, lessonsDbPath) {
  const claimed = {};
  const tx = db.transaction(() => {
    // The guidelines the app installed itself are shared, not the user's.
    const hasGuidelines = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_guideline_versions'`).get();
    if (hasGuidelines) {
      claimed.sharedGuidelines = db
        .prepare(
          `UPDATE knowledge_documents SET owner_user_id = 'shared'
           WHERE owner_user_id IS NULL AND id IN (SELECT document_id FROM knowledge_guideline_versions WHERE document_id IS NOT NULL)`
        )
        .run().changes;
    }
    for (const table of OWNED_TABLES) {
      claimed[table] = db.prepare(`UPDATE ${table} SET owner_user_id = ? WHERE owner_user_id IS NULL`).run(userId).changes;
    }
    // The one profile and its consent belonged to the only user there was.
    claimed.profile = db.prepare(`UPDATE user_profile SET id = ?, embedding_status = 'pending' WHERE id = 'default'`).run(userId).changes;
    if (claimed.profile) {
      // Its old search copy has no owner label, so it is deleted and rebuilt the next time the profile is saved.
      db.prepare(
        `INSERT OR IGNORE INTO pending_chroma_deletions (id, kind, target, attempts, last_error) VALUES (?, 'document', 'profile_default', 0, 'moved to a per-user profile')`
      ).run(`pdel_${randomUUID()}`);
    }
    claimed.consent = db
      .prepare(`UPDATE user_preferences SET key = ? WHERE key = 'memory_profile_consent' AND NOT EXISTS (SELECT 1 FROM user_preferences WHERE key = ?)`)
      .run(`memory_profile_consent:${userId}`, `memory_profile_consent:${userId}`).changes;
  });
  tx();

  if (fs.existsSync(lessonsDbPath)) {
    const lessons = new Database(lessonsDbPath);
    try {
      const columns = lessons.prepare(`PRAGMA table_info(lessons)`).all();
      if (columns.length > 0 && !columns.some(column => column.name === 'owner_user_id')) lessons.exec(`ALTER TABLE lessons ADD COLUMN owner_user_id TEXT`);
      if (columns.length > 0) {
        claimed.lessons = lessons.prepare(`UPDATE lessons SET owner_user_id = ? WHERE origin = 'patients' AND owner_user_id IS NULL`).run(userId).changes;
      }
    } finally {
      lessons.close();
    }
  }
  return claimed;
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [command, name] = positional;
  if (!command) fail('Usage: auth:users -- create|reset-password|disable|enable|delete|list ...');
  const guard = { env: { ...process.env, ORTHOAI_REQUIRE_ENCRYPTED_DATA: process.env.ORTHOAI_REQUIRE_ENCRYPTED_DATA ?? 'true' } };
  const dbPath = assertEncryptedPath(path.resolve(flags.db || process.env.MEMORY_DB_PATH || path.join(process.cwd(), '.data', 'orthoai.db')), guard);
  const lessonsDbPath = assertEncryptedPath(path.resolve(flags.lessonsDb || process.env.LESSONS_DB_PATH || path.join(process.cwd(), '.data', 'lessons.db')), guard);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  try {
    migrate(db);

    if (command === 'list') {
      for (const user of db.prepare(`SELECT name, role, disabled, created_at FROM users ORDER BY name`).all()) {
        console.log(`${user.name}\t${user.role}\t${user.disabled ? 'disabled' : 'active'}\t${user.created_at}`);
      }
      return;
    }
    if (!name) fail(`${command} needs a user name.`);

    if (command === 'create') {
      if (!ROLES.includes(flags.role)) fail(`--role must be one of: ${ROLES.join(', ')}`);
      if (flags.claimExisting && flags.role !== 'clinician') fail('--claim-existing gives patients to the user, so the role must be clinician.');
      if (db.prepare(`SELECT 1 FROM users WHERE name = ?`).get(name)) fail(`A user named ${name} already exists.`);
      const hash = hashPassword(await askNewPassword());
      const id = `user_${randomUUID()}`;
      db.prepare(`INSERT INTO users (id, name, role, password_hash, disabled, created_at) VALUES (?, ?, ?, ?, 0, ?)`).run(id, name.trim(), flags.role, hash, new Date().toISOString());
      console.log(`Created ${flags.role} ${name}.`);
      if (flags.claimExisting) console.log('Claimed existing data:', JSON.stringify(claimExisting(db, id, lessonsDbPath)));
      return;
    }

    const user = findUser(db, name);
    if (command === 'reset-password') {
      const hash = hashPassword(await askNewPassword());
      db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, user.id);
      db.prepare(`DELETE FROM auth_sessions WHERE user_id = ?`).run(user.id);
      db.prepare(`DELETE FROM auth_failures WHERE user_name = ?`).run(user.name);
      console.log(`Password changed for ${name}. Every session of ${name} was ended.`);
    } else if (command === 'disable' || command === 'enable') {
      db.prepare(`UPDATE users SET disabled = ? WHERE id = ?`).run(command === 'disable' ? 1 : 0, user.id);
      if (command === 'disable') db.prepare(`DELETE FROM auth_sessions WHERE user_id = ?`).run(user.id);
      console.log(`${name} is now ${command === 'disable' ? 'disabled' : 'active'}.`);
    } else if (command === 'delete') {
      const owned = OWNED_TABLES.map(table => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner_user_id = ?`).get(user.id).n]).filter(([, n]) => n > 0);
      if (owned.length > 0) fail(`Refused: ${name} still owns ${owned.map(([table, n]) => `${n} in ${table}`).join(', ')}. Delete that data in the app first, or disable the user instead.`);
      db.prepare(`DELETE FROM users WHERE id = ?`).run(user.id);
      console.log(`Deleted ${name}.`);
    } else {
      fail(`Unknown command ${command}.`);
    }
  } finally {
    db.close();
  }
}

main().catch(error => fail(error instanceof Error ? error.message : String(error)));
