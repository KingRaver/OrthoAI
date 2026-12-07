/**
 * POST /api/lessons/run: start a learning run now (a manual run: it waits 24 hours since the last one, not a week).
 * The scheduled run is the same code. Real patients are excluded from learning by default, so this only draws on patients someone included.
 */
import { requireUser } from '@/app/lib/auth/guard';
import { NextResponse } from 'next/server';
import { initializeStorage } from '@/app/lib/memory';
import { runLearningRound } from '@/app/lib/learning/rounds';

export async function POST(request: Request) {
  const auth = await requireUser(request, { roles: ['operator'] });
  if (!auth.ok) return auth.response;
  await initializeStorage();
  try {
    return NextResponse.json(await runLearningRound({ scheduled: false }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'The run failed.' }, { status: 500 });
  }
}
