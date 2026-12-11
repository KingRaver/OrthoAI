import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { decideRemote } from '@/app/lib/learning/researchTerms';
import { DEFAULT_EVIDENCE_QUERY, getClinicalKnowledgeBase } from '@/app/lib/knowledge/clinicalKnowledgeBase';
import type { KnowledgeSyncJobType } from '@/app/lib/knowledge/phase5Types';
import { readJsonBody } from '@/app/lib/http/body';
import { syncRequest } from '@/app/lib/http/schemas';

export const runtime = 'nodejs';

function parseJobType(value: unknown): KnowledgeSyncJobType | null {
  if (value === 'guideline_seed' || value === 'evidence_sync' || value === 'cleanup') {
    return value;
  }
  return null;
}

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const limit = Number.parseInt(req.nextUrl.searchParams.get('limit') || '50', 10);
  const manager = getClinicalKnowledgeBase();
  const jobs = manager.listSyncJobs(limit);
  const policy = manager.getStoragePolicy();
  return NextResponse.json({ jobs, policy, count: jobs.length });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const parsed = await readJsonBody(req, syncRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const action = body.action ?? 'enqueue';
  const manager = getClinicalKnowledgeBase();

  if (action === 'processNext') {
    const result = await manager.processNextSyncJob();
    return NextResponse.json(result);
  }

  if (action === 'seedPhase5') {
    const guidelineSummary = await manager.seedGuidelineTemplates(Boolean(body?.force));
    const referenceSummary = manager.seedReferenceItems(Boolean(body?.force));
    return NextResponse.json({ guidelineSummary, referenceSummary });
  }

  if (action === 'syncEvidence') {
    const sourceKey = typeof body?.sourceKey === 'string' ? body.sourceKey : 'pubmed';
    // R1-51 (D14): text leaves this computer only as approved medical terms. The built-in default query holds no patient text.
    let query = DEFAULT_EVIDENCE_QUERY;
    if (typeof body?.query === 'string' && body.query.trim()) {
      const remote = decideRemote(body.query, body?.approved === true);
      if (!remote.send) {
        return NextResponse.json(
          { error: 'Nothing was sent. The search needs approval of its terms.', research: { remote: false, terms: remote.terms, needsApproval: remote.needsApproval } },
          { status: 409 }
        );
      }
      query = remote.remoteQuery;
    }
    const maxResults = typeof body?.maxResults === 'number' ? body.maxResults : undefined;
    const sync = await manager.syncEvidence({
      sourceKey,
      query,
      maxResults,
      sinceDate: typeof body?.sinceDate === 'string' ? body.sinceDate : undefined,
    });
    return NextResponse.json({ sync });
  }

  if (action === 'cleanup') {
    const cleanup = await manager.enforceStoragePolicy();
    return NextResponse.json({ cleanup });
  }

  if (action === 'updatePolicy') {
    const policy = manager.updateStoragePolicy({
      max_chunk_characters: typeof body?.max_chunk_characters === 'number'
        ? body.max_chunk_characters
        : undefined,
      max_evidence_records: typeof body?.max_evidence_records === 'number'
        ? body.max_evidence_records
        : undefined,
      retention_days: typeof body?.retention_days === 'number'
        ? body.retention_days
        : undefined,
    });
    return NextResponse.json({ policy });
  }

  const jobType = parseJobType(body?.jobType);
  if (!jobType) {
    return NextResponse.json(
      { error: 'Invalid action or jobType. Use jobType: guideline_seed|evidence_sync|cleanup' },
      { status: 400 }
    );
  }

  // A queued evidence search carries its query to PubMed later, so it is held to the same rule now.
  const payload = body?.payload && typeof body.payload === 'object' ? { ...(body.payload as Record<string, unknown>) } : undefined;
  let queryApproval: { terms: string; userId: string } | undefined;
  if (payload && typeof payload.query === 'string' && payload.query.trim()) {
    const remote = decideRemote(payload.query, body?.approved === true);
    if (!remote.send) {
      return NextResponse.json(
        { error: 'Nothing was queued. The search needs approval of its terms.', research: { remote: false, terms: remote.terms, needsApproval: remote.needsApproval } },
        { status: 409 }
      );
    }
    payload.query = remote.remoteQuery;
    if (jobType === 'evidence_sync') queryApproval = { terms: remote.remoteQuery, userId: auth.user.id };
  } else if (payload && Object.hasOwn(payload, 'query')) {
    if (typeof payload.query !== 'string') return NextResponse.json({ error: 'query must be a string' }, { status: 400 });
    delete payload.query;
  }

  const evidencePayload = payload && jobType === 'evidence_sync' ? {
    ...(queryApproval ? { query: queryApproval.terms } : {}),
    ...(typeof payload.maxResults === 'number' ? { maxResults: payload.maxResults } : {}),
    ...(typeof payload.sourceKey === 'string' ? { sourceKey: payload.sourceKey } : {}),
  } : payload;
  const scheduledAt = typeof body?.scheduledAt === 'string' ? new Date(body.scheduledAt) : undefined;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) {
    return NextResponse.json({ error: 'scheduledAt must be a valid time' }, { status: 400 });
  }
  const job = manager.enqueueSyncJob({
    jobType,
    sourceKey: typeof body?.sourceKey === 'string' ? body.sourceKey : null,
    payload: evidencePayload,
    queryApproval,
    scheduledAt: scheduledAt?.toISOString(),
  });

  return NextResponse.json({ job }, { status: 201 });
}
