import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import {
  buildClinicalDecisionBundle,
  calculateKoos,
  calculateOdi,
  calculateWomac,
} from '@/app/lib/clinical/decisionSupport';
import { readJsonBody } from '@/app/lib/http/body';
import { clinicalDecisionRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const parsed = await readJsonBody(req, clinicalDecisionRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const action = body.action;

  if (action === 'bundle') {
    if (!body.complaint?.trim()) {
      return NextResponse.json({ error: 'complaint is required' }, { status: 400 });
    }

    const bundle = buildClinicalDecisionBundle({
      complaint: body.complaint,
      history: body.history ?? undefined,
      examFindings: body.examFindings ?? [],
      age: body.age ?? undefined,
      comorbidities: body.comorbidities ?? [],
      activityGoal: body.activityGoal ?? undefined,
      procedure: body.procedure ?? undefined,
      daysSinceInjury: body.daysSinceInjury ?? undefined,
    });

    return NextResponse.json({ bundle });
  }

  if (action === 'calc_womac') {
    if (!body.values) {
      return NextResponse.json({ error: 'values array is required' }, { status: 400 });
    }
    return NextResponse.json({ womac: calculateWomac(body.values) });
  }

  if (action === 'calc_koos') {
    const { pain, symptoms, adl, sport, qol } = body;
    if (pain === undefined || symptoms === undefined || adl === undefined || sport === undefined || qol === undefined) {
      const missing = (['pain', 'symptoms', 'adl', 'sport', 'qol'] as const).filter(field => body[field] === undefined);
      return NextResponse.json(
        { error: `Missing numeric fields: ${missing.join(', ')}` },
        { status: 400 }
      );
    }
    return NextResponse.json({
      koos: calculateKoos({ pain, symptoms, adl, sport, qol }),
    });
  }

  if (action === 'calc_odi') {
    if (!body.values) {
      return NextResponse.json({ error: 'values array is required' }, { status: 400 });
    }
    return NextResponse.json({ odi: calculateOdi(body.values) });
  }

  return NextResponse.json(
    { error: 'Unsupported action. Use bundle, calc_womac, calc_koos, or calc_odi.' },
    { status: 400 }
  );
}

