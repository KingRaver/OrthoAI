import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager } from '@/app/lib/cases';
import { getStorage, initializeStorage } from '@/app/lib/memory';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/cases/[id]/chat
 * R1-10 (D4): a patient's most recent saved chat, so it comes back after a page
 * reload. Only conversations owned by this patient are ever returned.
 */
export async function GET(_req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  await initializeStorage();

  const patientCase = getCaseManager().getCase(id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const storage = getStorage();
  const conversationId = storage.getLatestConversationIdForOwner(id);
  const messages = conversationId
    ? storage
        .getConversationMessages(conversationId)
        .filter(message => message.role === 'user' || message.role === 'assistant')
        .map(message => ({ id: message.id, role: message.role, content: message.content }))
    : [];

  return NextResponse.json({
    caseId: id,
    caseTitle: patientCase.title,
    conversationId,
    messages,
  });
}
