// @vitest-environment node
//
// REVIEW_01 R1-52: login, sessions, lock-out and host/origin checks, with the real guard,
// the real routes, real storage and real migrations in a temporary folder.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterTempApp, foundInFiles, type Review01Env } from './helpers/review01-env';
import { TEST_PASSWORD, makeAccount, request, enableRealAuth } from './helpers/auth';
import { hashPassword, verifyPassword } from '@/app/lib/auth/passwordHash.mjs';

enableRealAuth();

let env: Review01Env;
let db: () => import('better-sqlite3').Database;
let store: typeof import('@/app/lib/auth/store');
let loginRoute: typeof import('@/app/api/auth/login/route');
let meRoute: typeof import('@/app/api/auth/me/route');
let logoutRoute: typeof import('@/app/api/auth/logout/route');

beforeAll(async () => {
  env = enterTempApp('orthoai-auth-');
  const memory = await import('@/app/lib/memory');
  await memory.initializeStorage();
  db = () => memory.getStorage().getDatabase();
  store = await import('@/app/lib/auth/store');
  loginRoute = await import('@/app/api/auth/login/route');
  meRoute = await import('@/app/api/auth/me/route');
  logoutRoute = await import('@/app/api/auth/logout/route');
});

afterAll(async () => {
  const memory = await import('@/app/lib/memory');
  memory.closeStorage();
  env.cleanup();
});

function signIn(name: string, password: string, extra: Record<string, string> = {}) {
  return loginRoute.POST(request('/api/auth/login', { method: 'POST', body: { name, password }, headers: extra }));
}

describe('R1-52: password hashing', () => {
  it('accepts the right password and refuses a wrong, empty or malformed one', () => {
    const stored = hashPassword(TEST_PASSWORD);
    expect(stored.startsWith('scrypt$')).toBe(true);
    expect(stored).not.toContain(TEST_PASSWORD);
    expect(verifyPassword(TEST_PASSWORD, stored)).toBe(true);
    expect(verifyPassword('wrong wrong wrong', stored)).toBe(false);
    expect(verifyPassword('', stored)).toBe(false);
    expect(verifyPassword(TEST_PASSWORD, 'garbage')).toBe(false);
    expect(verifyPassword(TEST_PASSWORD, 'scrypt$1$1$1$AAAA$AAAA')).toBe(false);
  });

  it('uses a new salt each time and refuses a password under 12 characters', () => {
    expect(hashPassword(TEST_PASSWORD)).not.toBe(hashPassword(TEST_PASSWORD));
    expect(() => hashPassword('short')).toThrow(/at least 12/);
  });
});

describe('R1-52: signing in and out', () => {
  it('signs in, sets a strict HttpOnly cookie, and the cookie works on /api/auth/me', async () => {
    store.createUser('dr.ada', 'clinician', TEST_PASSWORD);
    const response = await signIn('dr.ada', TEST_PASSWORD);
    expect(response.status).toBe(200);
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/orthoai_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=strict/i);
    const cookie = setCookie.split(';')[0];
    const me = await meRoute.GET(request('/api/auth/me', { cookie }));
    expect(me.status).toBe(200);
    expect(((await me.json()) as { user: { name: string; role: string } }).user).toMatchObject({
      name: 'dr.ada',
      role: 'clinician',
    });
    // never the password hash
    expect(JSON.stringify(await (await meRoute.GET(request('/api/auth/me', { cookie }))).json())).not.toMatch(/scrypt/);
  });

  it('stores only a hash of the session token, and never a password', async () => {
    const response = await signIn('dr.ada', TEST_PASSWORD);
    const token = (response.headers.get('set-cookie') ?? '').split(';')[0].split('=')[1];
    expect(token.length).toBeGreaterThan(30);
    const rows = db().prepare(`SELECT token_hash FROM auth_sessions`).all() as { token_hash: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some(row => row.token_hash === token)).toBe(false);
    expect(rows.every(row => /^[0-9a-f]{64}$/.test(row.token_hash))).toBe(true);
    db().pragma('wal_checkpoint(TRUNCATE)');
    expect(foundInFiles(env.dir, token)).toEqual([]);
    expect(foundInFiles(env.dir, TEST_PASSWORD)).toEqual([]);
  });

  it('refuses a wrong password and an unknown user the same way', async () => {
    const wrong = await signIn('dr.ada', 'not the password 12');
    const unknown = await signIn('nobody', 'not the password 12');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('refuses a request with no body or fields', async () => {
    expect((await loginRoute.POST(request('/api/auth/login', { method: 'POST' }))).status).toBe(400);
    expect((await signIn('', TEST_PASSWORD)).status).toBe(400);
  });

  it('logs out: the cookie stops working', async () => {
    store.createUser('dr.out', 'clinician', TEST_PASSWORD);
    const cookie = ((await signIn('dr.out', TEST_PASSWORD)).headers.get('set-cookie') ?? '').split(';')[0];
    expect((await meRoute.GET(request('/api/auth/me', { cookie }))).status).toBe(200);
    expect((await logoutRoute.POST(request('/api/auth/logout', { method: 'POST', cookie }))).status).toBe(200);
    expect((await meRoute.GET(request('/api/auth/me', { cookie }))).status).toBe(401);
  });

  it('records sign-ins without a password', () => {
    const events = db().prepare(`SELECT user_name, event, ok FROM auth_events`).all() as { user_name: string; event: string; ok: number }[];
    expect(events.some(e => e.event === 'login' && e.ok === 1)).toBe(true);
    expect(events.some(e => e.event === 'login' && e.ok === 0)).toBe(true);
    expect(JSON.stringify(events)).not.toContain(TEST_PASSWORD);
  });
});

describe('R1-52: session limits', () => {
  it('ends a session idle for 12 hours', async () => {
    const account = makeAccount('idle.user', 'clinician');
    expect((await meRoute.GET(request('/api/auth/me', { cookie: account.cookie }))).status).toBe(200);
    db().prepare(`UPDATE auth_sessions SET last_seen = ? WHERE user_id = ?`).run(new Date(Date.now() - 13 * 3600_000).toISOString(), account.user.id);
    expect((await meRoute.GET(request('/api/auth/me', { cookie: account.cookie }))).status).toBe(401);
  });

  it('ends a session 7 days after sign-in, however active', async () => {
    const account = makeAccount('old.user', 'clinician');
    db().prepare(`UPDATE auth_sessions SET expires_at = ? WHERE user_id = ?`).run(new Date(Date.now() - 1000).toISOString(), account.user.id);
    expect((await meRoute.GET(request('/api/auth/me', { cookie: account.cookie }))).status).toBe(401);
  });

  it('ends every session when the user is disabled or the password is reset', async () => {
    const a = makeAccount('disabled.user', 'clinician');
    store.setDisabled(a.user.id, true);
    expect((await meRoute.GET(request('/api/auth/me', { cookie: a.cookie }))).status).toBe(401);
    expect((await signIn('disabled.user', TEST_PASSWORD)).status).toBe(401);

    const b = makeAccount('reset.user', 'reviewer');
    store.setPassword(b.user.id, 'a brand new password 1');
    expect((await meRoute.GET(request('/api/auth/me', { cookie: b.cookie }))).status).toBe(401);
    expect((await signIn('reset.user', TEST_PASSWORD)).status).toBe(401);
    expect((await signIn('reset.user', 'a brand new password 1')).status).toBe(200);
  });
});

describe('R1-52: repeated failures', () => {
  it('makes the user wait after 5 failures, even for the right password, and clears on success', async () => {
    store.createUser('locked.user', 'clinician', TEST_PASSWORD);
    for (let i = 0; i < 5; i++) expect((await signIn('locked.user', 'wrong password 123')).status).toBe(401);
    const blocked = await signIn('locked.user', TEST_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    db().prepare(`UPDATE auth_failures SET locked_until = ? WHERE user_name = ?`).run(new Date(Date.now() - 1000).toISOString(), 'locked.user');
    expect((await signIn('locked.user', TEST_PASSWORD)).status).toBe(200);
    expect(db().prepare(`SELECT 1 FROM auth_failures WHERE user_name = 'locked.user'`).get()).toBeUndefined();
  });

  it('doubles the wait with each further failure, up to 15 minutes', async () => {
    store.createUser('doubling.user', 'clinician', TEST_PASSWORD);
    const waits: number[] = [];
    for (let i = 0; i < 12; i++) {
      db().prepare(`UPDATE auth_failures SET locked_until = NULL WHERE user_name = 'doubling.user'`).run();
      await signIn('doubling.user', 'wrong password 123');
      waits.push(store.lockedForMs('doubling.user'));
    }
    expect(waits.slice(0, 4).every(w => w === 0)).toBe(true);
    expect(waits[4]).toBeGreaterThan(14_000);
    expect(waits[5]).toBeGreaterThan(waits[4] * 1.8);
    expect(Math.max(...waits)).toBeLessThanOrEqual(15 * 60_000);
    expect(waits[11]).toBeGreaterThan(14 * 60_000);
  });
});

describe('R02-C3 and R1-52: host and cross-site checks', () => {
  it('refuses a Host that is not this computer, on login and on a guarded route', async () => {
    store.createUser('host.user', 'clinician', TEST_PASSWORD);
    expect((await signIn('host.user', TEST_PASSWORD, { host: 'evil.example.com' })).status).toBe(403);
    const account = makeAccount('host.user2', 'clinician');
    const me = await meRoute.GET(request('/api/auth/me', { cookie: account.cookie, headers: { host: 'evil.example.com' } }));
    expect(me.status).toBe(403);
  });

  it('accepts localhost, 127.0.0.1 and [::1] with any port', async () => {
    const account = makeAccount('host.user3', 'clinician');
    for (const host of ['localhost:3000', '127.0.0.1:3000', '[::1]:3000', 'localhost']) {
      const me = await meRoute.GET(request('/api/auth/me', { cookie: account.cookie, headers: { host } }));
      expect(me.status, host).toBe(200);
    }
  });

  it('refuses a change that comes from another site, with or without an Origin header', async () => {
    const account = makeAccount('csrf.user', 'clinician');
    const post = (headers: Record<string, string>) =>
      logoutRoute.POST(request('/api/auth/logout', { method: 'POST', cookie: account.cookie, headers }));
    expect((await post({ origin: 'https://evil.example.com' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ origin: 'http://localhost:3000' })).status).toBe(200);
  });
});
