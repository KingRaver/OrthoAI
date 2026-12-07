// R1-52: shared by proxy.ts, the guard and the login routes. No imports from the database layer,
// so proxy.ts stays light.

export const SESSION_COOKIE = 'orthoai_session';

/** A session ends after this long without a request. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
/** A session ends this long after sign-in, whatever the activity. */
export const SESSION_ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;

export const ROLES = ['clinician', 'reviewer', 'operator'] as const;
export type Role = (typeof ROLES)[number];

export interface AuthUser {
  id: string;
  name: string;
  role: Role;
}

/** Paths that need no session. Everything else, page or API, needs one. */
export const PUBLIC_PATHS: readonly string[] = ['/login', '/api/auth/login', '/api/health'];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.includes(pathname.replace(/\/+$/, '') || '/');
}

/** Read one cookie from a Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return decodeURIComponent(part.slice(index + 1).trim());
  }
  return null;
}
