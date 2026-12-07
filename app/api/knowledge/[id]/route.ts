import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getKnowledgeManager } from '@/app/lib/knowledge';
import { initializeStorage } from '@/app/lib/memory';

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: Params) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const { id } = await params;
  const manager = getKnowledgeManager();
  const document = manager.getDocument(auth.user.id, id);
  if (!document) {
    return NextResponse.json({ error: 'document not found' }, { status: 404 });
  }
  const chunks = manager.listChunks(auth.user.id, id);
  return NextResponse.json({ document, chunks });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const { id } = await params;
  const manager = getKnowledgeManager();
  const deleted = manager.deleteDocument(auth.user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'document not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
