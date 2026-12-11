import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager, CaseLinkError } from '@/app/lib/cases';
import { initializeStorage } from '@/app/lib/memory';
import { readJsonBody } from '@/app/lib/http/body';
import { caseLinkRequest } from '@/app/lib/http/schemas';

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, context: Params) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const parsed = await readJsonBody(req, caseLinkRequest);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const manager = getCaseManager();
  try {
    const link = manager.linkConversation(auth.user.id, id, body.conversationId);
    return NextResponse.json({ link }, { status: 201 });
  } catch (error) {
    if (error instanceof CaseLinkError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}
