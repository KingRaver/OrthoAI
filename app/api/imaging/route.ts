import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getImagingManager, ImagingNotFoundError } from '@/app/lib/imaging';
import { readJsonBody } from '@/app/lib/http/body';
import { studyCreateRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const imaging = getImagingManager();
  const { searchParams } = new URL(req.url);

  const studies = imaging.listStudies(auth.user.id, {
    case_id: searchParams.get('caseId') || undefined,
    study_type: searchParams.get('studyType') || undefined,
    modality: searchParams.get('modality') || undefined,
    body_part: searchParams.get('bodyPart') || undefined,
    limit: Number(searchParams.get('limit') || '100'),
  });

  return NextResponse.json({ studies });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const parsed = await readJsonBody(req, studyCreateRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const imaging = getImagingManager();
  let study;
  try {
    study = imaging.createStudy(auth.user.id, {
    case_id: body.case_id ?? null,
    study_type: body.study_type,
    modality: body.modality ?? null,
    body_part: body.body_part ?? null,
    laterality: body.laterality ?? null,
    study_date: body.study_date ?? null,
    description: body.description ?? null,
    file_path: body.file_path ?? null,
    dicom_metadata: body.dicom_metadata ?? null,
    findings: body.findings ?? null,
    impression: body.impression ?? null,
    });
  } catch (error) {
    if (error instanceof ImagingNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    throw error;
  }

  return NextResponse.json({ study }, { status: 201 });
}

