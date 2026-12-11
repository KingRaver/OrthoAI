import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getMemoryManager, getStorage } from '@/app/lib/memory';
import {
  normalizeMemoryRuntimePreferences,
  persistMemoryRuntimePreferences,
  resolveMemoryPreferences,
} from '@/app/lib/memory/preferences';
import { readJsonBody } from '@/app/lib/http/body';
import { memoryPreferencesRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const auth = await requireUser(request, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const memory = getMemoryManager();
  await memory.initialize();
  return NextResponse.json({ preferences: resolveMemoryPreferences(getStorage()) });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const memory = getMemoryManager();
  await memory.initialize();
  const storage = getStorage();

  const parsed = await readJsonBody(req, memoryPreferencesRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const updates = body.preferences ?? body;

  const baseline = resolveMemoryPreferences(storage);
  const next = normalizeMemoryRuntimePreferences(
    { ...baseline, ...updates },
    baseline
  );

  persistMemoryRuntimePreferences(storage, next);

  return NextResponse.json({ preferences: next });
}
