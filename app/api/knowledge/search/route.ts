import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getKnowledgeManager } from '@/app/lib/knowledge';
import { initializeStorage } from '@/app/lib/memory';

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const body = await req.json();
  if (!body?.query) {
    return NextResponse.json({ error: 'query is required' }, { status: 400 });
  }

  const manager = getKnowledgeManager();
  const results = await manager.search(auth.user.id, body.query, {
    limit: body.limit,
    subspecialty: body.subspecialty,
    diagnosisTag: body.diagnosisTag,
    condition: body.condition,
    documentId: body.documentId
  });

  return NextResponse.json({ results });
}
