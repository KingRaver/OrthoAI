import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getImagingManager, ImagingNotFoundError } from '@/app/lib/imaging';
import { readJsonBody } from '@/app/lib/http/body';
import { studyUpdateRequest } from '@/app/lib/http/schemas';

type RouteContext = {
  params: Promise<{ id: string }>;
};

export const runtime = 'nodejs';

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const imaging = getImagingManager();
  const study = imaging.getStudy(auth.user.id, id);
  if (!study) {
    return NextResponse.json({ error: 'study not found' }, { status: 404 });
  }
  return NextResponse.json({ study });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const parsed = await readJsonBody(req, studyUpdateRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const imaging = getImagingManager();
  let study;
  try {
    study = imaging.updateStudy(auth.user.id, id, {
    case_id: body.case_id ?? undefined,
    study_type: body.study_type,
    modality: body.modality ?? undefined,
    body_part: body.body_part ?? undefined,
    laterality: body.laterality,
    study_date: body.study_date ?? undefined,
    description: body.description ?? undefined,
    file_path: body.file_path ?? undefined,
    dicom_metadata: body.dicom_metadata ?? undefined,
    findings: body.findings ?? undefined,
    impression: body.impression ?? undefined,
    });
  } catch (error) {
    if (error instanceof ImagingNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    throw error;
  }

  if (!study) {
    return NextResponse.json({ error: 'study not found' }, { status: 404 });
  }
  return NextResponse.json({ study });
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const imaging = getImagingManager();
  const deleted = imaging.deleteStudy(auth.user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'study not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}

