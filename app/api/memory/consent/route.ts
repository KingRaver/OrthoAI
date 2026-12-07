import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getMemoryManager } from '@/app/lib/memory';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const auth = await requireUser(request, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const memory = getMemoryManager();
  await memory.initialize();

  return NextResponse.json({ consent: memory.isProfileConsentGranted(auth.user.id) });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const memory = getMemoryManager();
  await memory.initialize();

  const { consent } = await req.json();
  const consentValue = Boolean(consent);
  await memory.updateProfileConsent(auth.user.id, consentValue);

  return NextResponse.json({ consent: consentValue });
}
