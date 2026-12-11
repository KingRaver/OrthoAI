import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getImagingManager } from '@/app/lib/imaging';
import { parseBody } from '@/app/lib/http/body';
import { annotationCreateRequest } from '@/app/lib/http/schemas';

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
  const annotations = imaging.listAnnotations(auth.user.id, id);
  return NextResponse.json({ annotations });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const raw: unknown = await req.json().catch(() => null);
  const imaging = getImagingManager();
  const study = imaging.getStudy(auth.user.id, id);
  if (!study) {
    return NextResponse.json({ error: 'study not found' }, { status: 404 });
  }

  // Checked after the study, so another user's study looks absent whatever was sent.
  const parsed = parseBody(raw, annotationCreateRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const annotation = imaging.createAnnotation(auth.user.id, {
    study_id: id,
    annotation_type: body.annotation_type,
    label: body.label ?? null,
    data: body.data,
  });

  return NextResponse.json({ annotation }, { status: 201 });
}

