// R1-52: every route calls requireUser first. proxy.ts is the first layer (no cookie, no entry);
// this is the second (the cookie must be a live session, and the role must be allowed).

import { NextResponse } from 'next/server';
import { SESSION_COOKIE, readCookie, type AuthUser, type Role } from './constants';
import { isAllowedHost, isSameOriginRequest, requestHost } from './host';
import { resolveSession } from './store';

export type GuardResult = { ok: true; user: AuthUser } | { ok: false; response: NextResponse };

function refuse(status: 401 | 403, error: string): GuardResult {
  return { ok: false, response: NextResponse.json({ error }, { status }) };
}

/**
 * @param request the incoming request
 * @param options.roles the roles that may use this route. Listed per route, never implied.
 */
export async function requireUser(request: Request, options: { roles: readonly Role[] }): Promise<GuardResult> {
  if (!isAllowedHost(requestHost(request))) return refuse(403, 'This host is not allowed.');
  if (!isSameOriginRequest(request)) return refuse(403, 'Cross-site request refused.');
  const token = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
  const user = await resolveSession(token);
  if (!user) return refuse(401, 'Sign in required.');
  if (!options.roles.includes(user.role)) return refuse(403, 'Your role cannot use this.');
  return { ok: true, user };
}

/** The same check for a server-rendered page. Returns the user or null. */
export async function sessionUserFromCookieHeader(cookieHeader: string | null): Promise<AuthUser | null> {
  return resolveSession(readCookie(cookieHeader, SESSION_COOKIE));
}
