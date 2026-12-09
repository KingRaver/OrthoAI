import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { getClinicalKnowledgeBase } from '@/app/lib/knowledge/clinicalKnowledgeBase';
import type { EvidenceLevel } from '@/app/lib/knowledge/phase5Types';
import { decideRemote } from '@/app/lib/learning/researchTerms';

export const runtime = 'nodejs';

function normalizeLevel(value: unknown): EvidenceLevel | undefined {
  if (typeof value !== 'string') return undefined;
  if (!/^level-[1-5]$/.test(value)) return undefined;
  return value as EvidenceLevel;
}

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const searchParams = req.nextUrl.searchParams;
  const query = searchParams.get('q') || '';
  const sourceKey = searchParams.get('sourceKey') || undefined;
  const includeRemote = searchParams.get('remote') === '1';
  const limit = Number.parseInt(searchParams.get('limit') || '8', 10);
  const minEvidenceLevel = normalizeLevel(searchParams.get('minLevel'));

  if (!query.trim()) {
    return NextResponse.json({ error: 'q query parameter is required' }, { status: 400 });
  }

  // R1-51 (D14): a remote search sends only the medical terms of the query, and only after approval (`approved=1`).
  const remote = includeRemote ? decideRemote(query, searchParams.get('approved') === '1') : null;
  const manager = getClinicalKnowledgeBase();
  const failedSources: string[] = [];
  const results = await manager.searchEvidence(query, {
    limit,
    sourceKey,
    includeRemote: Boolean(remote?.send),
    remoteQuery: remote?.remoteQuery,
    onRemoteFailure: source => failedSources.push(source),
    minEvidenceLevel,
  });

  return NextResponse.json({ results, count: results.length, research: remote && { remote: remote.send, terms: remote.terms, needsApproval: remote.needsApproval, failedSources } });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const body = await req.json();
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query) {
    return NextResponse.json({ error: 'query is required' }, { status: 400 });
  }

  const remote = body?.includeRemote ? decideRemote(query, body?.approved === true) : null;
  const manager = getClinicalKnowledgeBase();
  const failedSources: string[] = [];
  const results = await manager.searchEvidence(query, {
    limit: typeof body?.limit === 'number' ? body.limit : undefined,
    sourceKey: typeof body?.sourceKey === 'string' ? body.sourceKey : undefined,
    includeRemote: Boolean(remote?.send),
    remoteQuery: remote?.remoteQuery,
    onRemoteFailure: source => failedSources.push(source),
    minEvidenceLevel: normalizeLevel(body?.minEvidenceLevel),
  });

  return NextResponse.json({ results, count: results.length, research: remote && { remote: remote.send, terms: remote.terms, needsApproval: remote.needsApproval, failedSources } });
}
