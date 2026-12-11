import { NextRequest, NextResponse } from 'next/server';
import { SESSION_ABSOLUTE_MS, SESSION_COOKIE } from '@/app/lib/auth/constants';
import { isAllowedHost, isSameOriginRequest, requestHost } from '@/app/lib/auth/host';
import { login } from '@/app/lib/auth/store';
import { readJsonBody } from '@/app/lib/http/body';
import { loginRequest } from '@/app/lib/http/schemas';

/** Public route (R1-52): the only way in. Accounts are created by the operator, not here. */
export async function POST(request: NextRequest) {
  if (!isAllowedHost(requestHost(request))) {
    return NextResponse.json({ error: 'This host is not allowed.' }, { status: 403 });
  }
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: 'Cross-site request refused.' }, { status: 403 });
  }
  const parsed = await readJsonBody(request, loginRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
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
