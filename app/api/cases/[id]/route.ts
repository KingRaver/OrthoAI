import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager } from '@/app/lib/cases';
import { deleteCaseWithChats, previewCaseDeletion } from '@/app/lib/cases/deletion';
import { initializeStorage } from '@/app/lib/memory';
import { afterPatientDeleted, applyLearningScope } from '@/app/lib/learning/forgetting';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const manager = getCaseManager();
  const patientCase = manager.getCase(auth.user.id, id);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  const events = manager.listEvents(auth.user.id, id);
  const links = manager.listLinkedConversations(auth.user.id, id);

  return NextResponse.json({ case: patientCase, events, conversations: links });
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const { made_up: madeUp, exclude_from_learning: excluded, ...updates } = await req.json();
  // The learning scope changes only through its own path, which also forgets (R1-47, R1-55), and only with a real boolean.
  for (const [name, value] of [['made_up', madeUp], ['exclude_from_learning', excluded]] as const) {
    if (value !== undefined && typeof value !== 'boolean') {
      return NextResponse.json({ error: `${name} must be true or false` }, { status: 400 });
    }
  }
  const manager = getCaseManager();
  let patientCase = manager.updateCase(auth.user.id, id, updates);
  if (!patientCase) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }
  let lessonsRetired: string[] = [];
  if (madeUp !== undefined || excluded !== undefined) {
    const scoped = applyLearningScope(auth.user.id, id, { madeUp, excluded });
    if (!scoped) return NextResponse.json({ error: 'case not found' }, { status: 404 });
    patientCase = scoped.patient;
    lessonsRetired = scoped.lessonsRetired;
  }

  return NextResponse.json({ case: patientCase, lessonsRetired: lessonsRetired.length });
}

/**
 * DELETE /api/cases/[id]?confirm=true
 * Deletes the patient with their chats, summaries, logged question text, search
 * copies and imaging records (D5, Q20). Final: older backups are not reached (Q21).
 * Without confirm=true nothing is deleted and the preview is returned.
 */
export async function DELETE(req: NextRequest, context: RouteContext) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();

  if (req.nextUrl.searchParams.get('confirm') !== 'true') {
    const preview = previewCaseDeletion(id, auth.user.id);
    if (!preview) {
      return NextResponse.json({ error: 'case not found' }, { status: 404 });
    }
    return NextResponse.json(
      { error: 'Confirmation required. Nothing was deleted.', requiresConfirmation: true, preview },
      { status: 409 }
    );
  }

  const result = await deleteCaseWithChats(id, auth.user.id);
  if (!result.deleted) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  // R1-47: lessons that lost this patient's support are retired now.
  let lessonsRetired = 0;
  try {
    lessonsRetired = afterPatientDeleted().length;
  } catch (error) {
    result.warnings.push(`Lessons that depended on this patient could not be re-checked yet: ${error instanceof Error ? error.message : String(error)}`);
  }

  return NextResponse.json({
    success: true,
    lessonsRetired,
    conversationsDeleted: result.conversationsDeleted,
    searchCopiesPending: result.searchCopiesPending,
    warnings: result.warnings,
  });
}
