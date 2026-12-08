/**
 * The lessons screen's API (R1-45, D10, D16). GET lists lessons with their checks, how many patients support each (a count, never
 * names), the answers flagged by a "not helpful" vote, and the autonomy policy (read only: no request here can raise a level).
 * POST: approve, reject, undo, or edit one lesson. An edited lesson goes through every check again.
 */
import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { lessonSupport } from '@/app/lib/clinical/lessonSources';
import { modeAnalytics } from '@/app/lib/domain/modeAnalytics';
import { withLessonStore } from '@/app/lib/learning/forgetting';
import { buildPrivacyContext, toDraftContext } from '@/app/lib/learning/privacyContext';
import { copyReplacementSources, eligibleLessonSources, lessonHasApprovedGuidance } from '@/app/lib/learning/lessonEligibility';
import { lessonCitationLinks } from '@/app/lib/learning/guidance';
import { approveAfterDrift, testEditedLesson } from '@/app/lib/learning/rounds';
import { editLesson, policyFromEnv, rejectLesson, undoLesson } from '@/app/lib/lessons/approval';
import { LessonStore, LessonStoreRefusal } from '@/app/lib/lessons/store';
import { makePrivacyCheck } from '@/app/lib/lessons/privacyStack';

export async function GET(request: Request) {
  const auth = await requireUser(request, { roles: ['reviewer', 'operator'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const support = new Map(lessonSupport().map(row => [row.lessonId, row]));
  const body = withLessonStore(store => {
    let withheldForGuidance = 0;
    // R1-53, Q14: a reviewer sees lessons and counts, never whose patients they came from.
    const present = (status: 'pending' | 'active' | 'retired') =>
      store.listByStatus(status).filter(lesson => {
        if (lessonHasApprovedGuidance(lesson)) return true;
        if (status !== 'retired') withheldForGuidance += 1;
        return false;
      }).map(stored => {
        const lesson = { ...stored };
        delete lesson.ownerUserId;
        return lesson;
      }).map(lesson => ({
        ...lesson,
        checks: store.listChecks(lesson.id),
        driftChecks: store.listDriftChecks(lesson.id),
        audit: store.listAudit(lesson.id),
        citations: lessonCitationLinks(lesson.sources),
        supportingPatients: lesson.origin === 'patients' ? support.get(lesson.id)?.patients ?? 0 : null,
      }));
    return { pending: present('pending'), active: present('active'), retired: present('retired').slice(-20), withheldForGuidance };
  });
  let flagged: ReturnType<typeof modeAnalytics.listFlaggedAnswers> = [];
  try {
    flagged = modeAnalytics.listFlaggedAnswers(50);
  } catch {
    flagged = [];
  }
  return NextResponse.json({ ...body, flaggedAnswers: flagged, autonomy: policyFromEnv(), canManageGuidance: auth.user.role === 'operator' });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  const body = (await req.json().catch(() => null)) as { action?: string; lessonId?: string; situation?: string; advice?: string; reason?: string } | null;
  if (!body || typeof body.lessonId !== 'string' || typeof body.action !== 'string') {
    return NextResponse.json({ error: 'action and lessonId are required' }, { status: 400 });
  }
  const { lessonId } = body;
  try {
    if (body.action === 'approve') {
      const drift = await approveAfterDrift(lessonId);
      if (drift.outcome !== 'passed') {
        return NextResponse.json({ error: `Approval did not complete. Drift check ${drift.outcome} (${drift.reason.replaceAll('_', ' ')}).`, drift }, { status: 409 });
      }
    }
    else if (body.action === 'reject') withLessonStore(store => rejectLesson(store, lessonId));
    else if (body.action === 'undo') withLessonStore(store => undoLesson(store, lessonId));
    else if (body.action === 'edit') {
      if (![body.situation, body.advice, body.reason].every(value => typeof value === 'string')) {
        return NextResponse.json({ error: 'situation, advice and reason are required' }, { status: 400 });
      }
      const old = withLessonStore(store => store.getLesson(lessonId));
      if (!old) return NextResponse.json({ error: 'lesson not found' }, { status: 404 });
      let sources: ReturnType<typeof eligibleLessonSources> = [];
      if (old.origin === 'patients') {
        try { sources = eligibleLessonSources(old); } catch {
          return NextResponse.json({ error: 'The lesson needs eligible sources from recreated cases.' }, { status: 409 });
        }
      }
      const privacy = buildPrivacyContext({ sources, origin: old.origin === 'patients' ? 'patients' : 'benchmark' });
      const open = new LessonStore();
      let outcome: Awaited<ReturnType<typeof editLesson>>;
      try {
        outcome = await editLesson(
          open,
          lessonId,
          { situation: body.situation!, advice: body.advice!, reason: body.reason! },
          { ...toDraftContext(old.sources, makePrivacyCheck(privacy)), copySources: copyReplacementSources, testCheck: testEditedLesson }
        );
      } finally {
        open.close();
      }
      if (!outcome.ok) return NextResponse.json({ error: 'The edited lesson did not pass the checks.', layer: outcome.layer, code: outcome.code }, { status: 422 });
      return NextResponse.json({ success: true, id: outcome.id });
    } else {
      return NextResponse.json({ error: 'unknown action' }, { status: 400 });
    }
  } catch (error) {
    const refused = error instanceof LessonStoreRefusal || (error instanceof Error && /cannot be approved|Only a/.test(error.message));
    return NextResponse.json({ error: error instanceof Error ? error.message : 'failed' }, { status: refused ? 409 : 500 });
  }
  return NextResponse.json({ success: true });
}

