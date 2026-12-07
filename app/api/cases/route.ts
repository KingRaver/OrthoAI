import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager } from '@/app/lib/cases';
import { initializeStorage } from '@/app/lib/memory';

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const { searchParams } = new URL(req.url);
  const limit = parseInt(searchParams.get('limit') || '50', 10);
  const offset = parseInt(searchParams.get('offset') || '0', 10);

  const manager = getCaseManager();
  const cases = manager.listCases(auth.user.id, limit, offset);

  return NextResponse.json({ cases });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const body = await req.json();
  if (!body?.title) {
    return NextResponse.json({ error: 'title is required' }, { status: 400 });
  }

  const manager = getCaseManager();
  const patientCase = manager.createCase(auth.user.id, {
    title: body.title,
    status: body.status,
    demographics: body.demographics,
    history: body.history,
    complaints: body.complaints,
    imaging: body.imaging,
    labs: body.labs,
    medications: body.medications,
    allergies: body.allergies,
    tags: body.tags,
    // D27: real unless the operator says the patient is invented; a real patient starts out of learning (D18).
    made_up: body.made_up === true,
    exclude_from_learning: typeof body.exclude_from_learning === 'boolean' ? body.exclude_from_learning : undefined
  });

  return NextResponse.json({ case: patientCase }, { status: 201 });
}
