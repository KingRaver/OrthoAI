import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/app/lib/auth/guard';

export async function GET(request: NextRequest) {
  const auth = await requireUser(request, { roles: ['clinician', 'reviewer', 'operator'] });
  if (!auth.ok) return auth.response;
  return NextResponse.json({ user: auth.user });
}
