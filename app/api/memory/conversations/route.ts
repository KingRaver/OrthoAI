import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/app/lib/auth/guard';
import { getMemoryManager, getStorage, initializeStorage } from '@/app/lib/memory';

export const runtime = 'nodejs';
const PAGE_SIZE = 25;

export async function GET(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const page = Number(req.nextUrl.searchParams.get('page') ?? '1');
  const offset = (page - 1) * PAGE_SIZE;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(page)) {
    return NextResponse.json({ error: 'Invalid page.' }, { status: 400 });
  }
  await initializeStorage();
  const rows = getStorage().getAllConversations(auth.user.id, PAGE_SIZE + 1, offset);
  return NextResponse.json({
    conversations: rows.slice(0, PAGE_SIZE).map(({ id, title, updated_at, owner_case_id }) => ({ id, title, updated_at, owner_case_id })),
    hasMore: rows.length > PAGE_SIZE,
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'A conversation ID is required.' }, { status: 400 });
  await initializeStorage();
  if (!getStorage().deleteConversation(id, auth.user.id)) {
    return NextResponse.json({ error: 'Conversation not found.' }, { status: 404 });
  }
  const { pending } = await getMemoryManager().removeConversationSearchCopies([id]);
  return NextResponse.json({ deleted: true, searchCopyPending: pending > 0 });
}
