import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager } from '@/app/lib/cases';
import { deleteCaseWithChats, previewCaseDeletion } from '@/app/lib/cases/deletion';
import { initializeStorage } from '@/app/lib/memory';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  await initializeStorage();
  const manager = getCaseManager();
  const patientCase = manager.getCase(id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const events = manager.listEvents(id);
  const links = manager.listLinkedConversations(id);

  return NextResponse.json({ case: patientCase, events, conversations: links });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  await initializeStorage();
  const updates = await req.json();
  const manager = getCaseManager();
  const patientCase = manager.updateCase(id, updates);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  return NextResponse.json({ case: patientCase });
}

/**
 * DELETE /api/cases/[id]?confirm=true
 * Deletes the patient with their chats, summaries, logged question text, search
 * copies and imaging records (D5, Q20). Final: older backups are not reached (Q21).
 * Without confirm=true nothing is deleted and the preview is returned.
 */
export async function DELETE(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  await initializeStorage();

  if (req.nextUrl.searchParams.get('confirm') !== 'true') {
    const preview = previewCaseDeletion(id);
    if (!preview) {
      return NextResponse.json({ error: 'case not found' }, { status: 404 });
    }
    return NextResponse.json(
      { error: 'Confirmation required. Nothing was deleted.', requiresConfirmation: true, preview },
      { status: 409 }
    );
  }

  const result = await deleteCaseWithChats(id);
  if (!result.deleted) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  return NextResponse.json({
    success: true,
    conversationsDeleted: result.conversationsDeleted,
    searchCopiesPending: result.searchCopiesPending,
    warnings: result.warnings,
  });
}
