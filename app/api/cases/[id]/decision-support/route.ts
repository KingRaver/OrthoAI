import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager } from '@/app/lib/cases';
import { initializeStorage } from '@/app/lib/memory';
import {
  buildCaseDashboard,
  buildClinicalDecisionBundle,
} from '@/app/lib/clinical/decisionSupport';
import { readJsonBody } from '@/app/lib/http/body';
import { caseDecisionRequest } from '@/app/lib/http/schemas';

type RouteContext = {
  params: Promise<{ id: string }>;
};

function parseAge(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  const manager = getCaseManager();
  const patientCase = manager.getCase(auth.user.id, id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const events = manager.listEvents(auth.user.id, id);
  const { searchParams } = new URL(req.url);
  const complaintOverride = searchParams.get('complaint');
  const historyOverride = searchParams.get('history');

  const demographics = patientCase.demographics as Record<string, unknown> | null;
  const bundle = buildClinicalDecisionBundle({
    complaint: complaintOverride || patientCase.complaints || patientCase.title,
    history: historyOverride || patientCase.history || undefined,
    examFindings: [],
    age: parseAge(demographics?.age),
    comorbidities: toStringArray(demographics?.comorbidities),
    activityGoal: typeof demographics?.activityGoal === 'string' ? demographics.activityGoal : undefined,
  });

  return NextResponse.json({
    caseId: id,
    bundle,
    dashboard: buildCaseDashboard(patientCase, events),
  });
}

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  const manager = getCaseManager();
  const patientCase = manager.getCase(auth.user.id, id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const parsed = await readJsonBody(req, caseDecisionRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const events = manager.listEvents(auth.user.id, id);
  const demographics = patientCase.demographics as Record<string, unknown> | null;

  const bundle = buildClinicalDecisionBundle({
    complaint: body.complaint ?? (patientCase.complaints || patientCase.title),
    history: body.history ?? (patientCase.history || undefined),
    examFindings: body.examFindings ?? [],
    age: parseAge(body.age ?? demographics?.age),
    comorbidities: body.comorbidities ?? toStringArray(demographics?.comorbidities),
    activityGoal: body.activityGoal
      ?? (typeof demographics?.activityGoal === 'string' ? demographics.activityGoal : undefined),
    procedure: body.procedure ?? undefined,
    daysSinceInjury: body.daysSinceInjury ?? undefined,
  });

  return NextResponse.json({
    caseId: id,
    bundle,
    dashboard: buildCaseDashboard(patientCase, events),
  });
}

