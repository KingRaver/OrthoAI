// Helpers for tests that check login for real (R1-52, R1-53).
import { NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/app/lib/auth/constants';
import { createSession, createUser } from '@/app/lib/auth/store';
import type { AuthUser, Role } from '@/app/lib/auth/constants';

export const TEST_PASSWORD = 'correct horse battery staple';

/** Use the real guard in this test file. Call at the top of the file, before any route is imported. */
export function enableRealAuth(): void {
  globalThis.__REAL_AUTH__ = true;
}

/** Act as this user in a test that uses the stand-in guard. Pass undefined to go back to the default. */
export function actAs(user: AuthUser | undefined): void {
  globalThis.__TEST_USER__ = user;
}

export interface TestAccount {
  user: AuthUser;
  cookie: string;
}

/** Create a user and a live session. Needs the patient store to be open. */
export function makeAccount(name: string, role: Role): TestAccount {
  const user = createUser(name, role, TEST_PASSWORD);
  const { token } = createSession(user.id);
  return { user, cookie: `${SESSION_COOKIE}=${token}` };
}

export function request(
  path: string,
  options: { method?: string; cookie?: string | null; body?: unknown; headers?: Record<string, string> } = {}
): NextRequest {
  const headers: Record<string, string> = { host: 'localhost:3000', ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  return new NextRequest(`http://localhost:3000${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}
