import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getKnowledgeManager } from '@/app/lib/knowledge';
import { initializeStorage } from '@/app/lib/memory';
import { readJsonBody } from '@/app/lib/http/body';
import { knowledgeSearchRequest } from '@/app/lib/http/schemas';

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const parsed = await readJsonBody(req, knowledgeSearchRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const manager = getKnowledgeManager();
  const results = await manager.search(auth.user.id, body.query, {
    limit: body.limit,
    subspecialty: body.subspecialty ?? undefined,
    diagnosisTag: body.diagnosisTag ?? undefined,
    condition: body.condition ?? undefined,
    documentId: body.documentId ?? undefined
  });

  return NextResponse.json({ results });
}
