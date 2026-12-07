import { NextRequest, NextResponse } from 'next/server';
import { SESSION_ABSOLUTE_MS, SESSION_COOKIE } from '@/app/lib/auth/constants';
import { isAllowedHost, isSameOriginRequest, requestHost } from '@/app/lib/auth/host';
import { login } from '@/app/lib/auth/store';

/** Public route (R1-52): the only way in. Accounts are created by the operator, not here. */
export async function POST(request: NextRequest) {
  if (!isAllowedHost(requestHost(request))) {
    return NextResponse.json({ error: 'This host is not allowed.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as { name?: unknown; password?: unknown } | null;
  if (!body || typeof body.name !== 'string' || typeof body.password !== 'string' || !body.name.trim()) {
    return NextResponse.json({ error: 'name and password are required' }, { status: 400 });
  }
  const result = await login(body.name, body.password);
  if (!result.ok) {
    const response = NextResponse.json({ error: result.error }, { status: result.status });
    if (result.retryAfterSeconds) response.headers.set('Retry-After', String(result.retryAfterSeconds));
    return response;
  }
  const secure =
    new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  const response = NextResponse.json({ user: result.user });
  response.cookies.set(SESSION_COOKIE, result.token, {
    httpOnly: true,
    sameSite: 'strict',
    secure,
    path: '/',
    maxAge: Math.floor(SESSION_ABSOLUTE_MS / 1000),
  });
  return response;
}
