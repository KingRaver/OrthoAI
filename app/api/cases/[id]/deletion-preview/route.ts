import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { previewCaseDeletion } from '@/app/lib/cases/deletion';
import { initializeStorage } from '@/app/lib/memory';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** R1-38: what deleting this patient would remove, shown before the operator confirms. */
export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const preview = previewCaseDeletion(id, auth.user.id);
  if (!preview) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }
  return NextResponse.json({ preview });
}
