import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getImagingManager, ImagingNotFoundError } from '@/app/lib/imaging';
import { readJsonBody } from '@/app/lib/http/body';
import { comparisonRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const imaging = getImagingManager();
  const { searchParams } = new URL(req.url);
  const studyId = searchParams.get('studyId');
  if (!studyId) {
    return NextResponse.json({ error: 'studyId is required' }, { status: 400 });
  }

  const comparisons = imaging.listComparisonsForStudy(auth.user.id, studyId);
  return NextResponse.json({ comparisons });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const parsed = await readJsonBody(req, comparisonRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const imaging = getImagingManager();
  let comparison;
  try {
    comparison = imaging.createComparison(
      auth.user.id,
      body.studyId1,
      body.studyId2,
      body.comparisonType ?? undefined,
      body.notes ?? undefined
    );
  } catch (error) {
    if (error instanceof ImagingNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    throw error;
  }

  return NextResponse.json({ comparison }, { status: 201 });
}

