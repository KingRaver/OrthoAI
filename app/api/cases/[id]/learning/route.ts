import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getCaseManager } from '@/app/lib/cases';
import { getClinicalLearningManager } from '@/app/lib/clinical/learning';
import { readJsonBody } from '@/app/lib/http/body';
import { experimentRequest } from '@/app/lib/http/schemas';

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  const caseManager = getCaseManager();
  const patientCase = caseManager.getCase(auth.user.id, id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const learning = getClinicalLearningManager();

  return NextResponse.json({
    caseId: id,
    summary: learning.getCaseLearningSummary(id),
    corrections: learning.listCorrections(id, 20),
    experiments: learning.listExperiments(id, 20),
    crossCasePatterns: learning.getCrossCasePatterns(auth.user.id, 10),
    userPreferenceProfile: learning.getUserPreferenceProfile(auth.user.id),
  });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  const caseManager = getCaseManager();
  const patientCase = caseManager.getCase(auth.user.id, id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const parsed = await readJsonBody(req, experimentRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const learning = getClinicalLearningManager();
  const experiment = learning.addExperiment({
    caseId: id,
    strategyVariant: body.strategyVariant,
    responseQuality: body.responseQuality,
    userFeedback: body.userFeedback ?? undefined,
  });

  return NextResponse.json({ experiment }, { status: 201 });
}

