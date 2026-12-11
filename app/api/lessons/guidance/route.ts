import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/app/lib/auth/guard';
import { initializeStorage } from '@/app/lib/memory';
import { GuidanceRefusal, saveGuidanceApproval, searchGuidanceReviews } from '@/app/lib/learning/guidance';
import { readJsonBody } from '@/app/lib/http/body';
import { guidanceRequest } from '@/app/lib/http/schemas';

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
  const parsed = await readJsonBody(req, guidanceRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  await initializeStorage();
  try {
    return NextResponse.json({ article: saveGuidanceApproval(body.id, body.revision, body.selected, auth.user.id) });
  } catch (error) {
    if (error instanceof GuidanceRefusal) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
