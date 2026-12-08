import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/app/lib/auth/guard';
import { initializeStorage } from '@/app/lib/memory';
import { GuidanceRefusal, saveGuidanceApproval, searchGuidanceReviews } from '@/app/lib/learning/guidance';

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const query = req.nextUrl.searchParams.get('q')?.trim() ?? '';
  return NextResponse.json({ articles: searchGuidanceReviews(query) });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  const body = await req.json().catch(() => null) as { id?: unknown; revision?: unknown; selected?: unknown } | null;
  if (!body || typeof body.id !== 'string' || typeof body.revision !== 'string' || !Array.isArray(body.selected)) {
    return NextResponse.json({ error: 'Select sentences from an article before saving.' }, { status: 400 });
  }
  await initializeStorage();
  try {
    return NextResponse.json({ article: saveGuidanceApproval(body.id, body.revision, body.selected, auth.user.id) });
  } catch (error) {
    if (error instanceof GuidanceRefusal) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
