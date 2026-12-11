import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getCaseManager } from '@/app/lib/cases';
import { getClinicalLearningManager } from '@/app/lib/clinical/learning';
import { readJsonBody } from '@/app/lib/http/body';
import { correctionRequest } from '@/app/lib/http/schemas';

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  const caseManager = getCaseManager();
  if (!caseManager.getCase(auth.user.id, id)) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get('limit') || '50');
  const learning = getClinicalLearningManager();
  const corrections = learning.listCorrections(id, limit);
  return NextResponse.json({ corrections });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  const caseManager = getCaseManager();
  if (!caseManager.getCase(auth.user.id, id)) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const parsed = await readJsonBody(req, correctionRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const learning = getClinicalLearningManager();
  const correction = learning.addCorrection({
    caseId: id,
    sourceMessage: body.sourceMessage,
    correctedRecommendation: body.correctedRecommendation,
    subspecialty: body.subspecialty ?? null,
    diagnosisTag: body.diagnosisTag ?? null,
  });

  return NextResponse.json({ correction }, { status: 201 });
}

