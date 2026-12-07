// R1-52 / R02-C3: the first layer of login. Runs for every page and API request.
// It refuses a Host that is not this computer, lets the public paths through, and turns away a
// request with no session cookie (401 for the API, a redirect to /login for a page). It only checks
// that a cookie is present; each route checks that it is a live session (app/lib/auth/guard.ts).

import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, isPublicPath } from '@/app/lib/auth/constants';
import { isAllowedHost, requestHost } from '@/app/lib/auth/host';

export function proxy(request: NextRequest) {
  if (!isAllowedHost(requestHost(request))) {
    return NextResponse.json({ error: 'This host is not allowed.' }, { status: 403 });
  }
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();
  if (request.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();
  if (pathname.startsWith('/api/')) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
