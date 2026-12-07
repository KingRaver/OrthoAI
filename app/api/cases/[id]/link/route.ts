import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager, CaseLinkError } from '@/app/lib/cases';
import { initializeStorage } from '@/app/lib/memory';

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, context: Params) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const body = await req.json();
  if (!body?.conversationId) {
    return NextResponse.json({ error: 'conversationId is required' }, { status: 400 });
  }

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
