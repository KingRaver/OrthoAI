import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, readCookie } from '@/app/lib/auth/constants';
import { requireUser } from '@/app/lib/auth/guard';
import { logout } from '@/app/lib/auth/store';

export async function POST(request: NextRequest) {
  const auth = await requireUser(request, { roles: ['clinician', 'reviewer', 'operator'] });
  if (!auth.ok) return auth.response;
  await logout(readCookie(request.headers.get('cookie'), SESSION_COOKIE));
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return response;
}
