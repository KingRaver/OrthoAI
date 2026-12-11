import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getClinicalKnowledgeBase } from '@/app/lib/knowledge/clinicalKnowledgeBase';
import type { KnowledgeSourceCategory } from '@/app/lib/knowledge/phase5Types';
import { readJsonBody } from '@/app/lib/http/body';
import { sourceToggleRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

function parseCategory(value: string | null): KnowledgeSourceCategory | undefined {
  if (!value) return undefined;
  if (value === 'guideline' || value === 'evidence' || value === 'reference') {
    return value;
  }
  return undefined;
}

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const category = parseCategory(req.nextUrl.searchParams.get('category'));
  const manager = getClinicalKnowledgeBase();
  const sources = manager.listSources(category);
  return NextResponse.json({ sources, count: sources.length });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const parsed = await readJsonBody(req, sourceToggleRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const manager = getClinicalKnowledgeBase();
  const source = manager.setSourceEnabled(body.sourceKey, body.enabled);
  if (!source) {
    return NextResponse.json({ error: 'source not found' }, { status: 404 });
  }

  return NextResponse.json({ source });
}
