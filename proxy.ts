// R1-52 / R02-C3: the first layer of login. Runs for every page and API request.
// It refuses a Host that is not this computer, lets the public paths through, and turns away a
// request with no session cookie (401 for the API, a redirect to /login for a page). It only checks
// that a cookie is present; each route checks that it is a live session (app/lib/auth/guard.ts).
// R02-L1: everything it lets through gets the Content-Security-Policy.

import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, isPublicPath } from '@/app/lib/auth/constants';
import { isAllowedHost, requestHost } from '@/app/lib/auth/host';
import { contentSecurityPolicy } from '@/app/lib/http/csp';

function allow(request: NextRequest) {
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()));
  // Next reads the nonce from the request's copy of the header and puts it on the scripts it renders.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export function proxy(request: NextRequest) {
  if (!isAllowedHost(requestHost(request))) {
    return NextResponse.json({ error: 'This host is not allowed.' }, { status: 403 });
  }
  const { pathname } = request.nextUrl;
  if (isPublicPath(pathname)) return allow(request);
  if (request.cookies.get(SESSION_COOKIE)?.value) return allow(request);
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
