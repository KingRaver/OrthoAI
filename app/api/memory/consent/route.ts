import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getMemoryManager } from '@/app/lib/memory';
import { readJsonBody } from '@/app/lib/http/body';
import { consentRequest } from '@/app/lib/http/schemas';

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

  const parsed = await readJsonBody(req, consentRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const consentValue = body.consent;
  await memory.updateProfileConsent(auth.user.id, consentValue);

  return NextResponse.json({ consent: consentValue });
}
