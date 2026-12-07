import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getImagingManager } from '@/app/lib/imaging';

type RouteContext = {
  params: Promise<{ id: string }>;
};

export const runtime = 'nodejs';

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const body = await req.json();
  const imaging = getImagingManager();
  const annotation = imaging.updateAnnotation(auth.user.id, id, {
    annotation_type: typeof body?.annotation_type === 'string' ? body.annotation_type : undefined,
    label: typeof body?.label === 'string' ? body.label : body?.label ?? undefined,
    data: typeof body?.data === 'object' ? body.data : body?.data ?? undefined,
  });

  if (!annotation) {
    return NextResponse.json({ error: 'annotation not found' }, { status: 404 });
  }
  return NextResponse.json({ annotation });
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const imaging = getImagingManager();
  const deleted = imaging.deleteAnnotation(auth.user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'annotation not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}

