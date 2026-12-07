import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getCaseManager } from '@/app/lib/cases';
import { initializeStorage } from '@/app/lib/memory';

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, context: Params) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  await initializeStorage();
  const manager = getCaseManager();
  const summary = manager.exportSummary(auth.user.id, id);
  if (!summary) {
    return NextResponse.json({ error: 'case not found' }, { status: 404 });
  }

  return new NextResponse(summary, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="case_${id}.txt"`
    }
  });
}
