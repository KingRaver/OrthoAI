import { NextResponse } from 'next/server';
import { sessionUserFromCookieHeader } from '@/app/lib/auth/guard';
import { getSystemHealthSnapshot } from '@/app/lib/system/health';

export const runtime = 'nodejs';

/**
 * Public route (R1-52). Without a session it answers only "ok", "degraded" or "down" and the time:
 * nothing about the machine, the models or the data. With a session it returns the full snapshot.
 */
export async function GET(request: Request) {
  const user = await sessionUserFromCookieHeader(request.headers.get('cookie')).catch(() => null);
  try {
    const snapshot = await getSystemHealthSnapshot();
    const statusCode = snapshot.status === 'down' ? 503 : 200;
    if (!user) {
      return NextResponse.json({ status: snapshot.status, timestamp: snapshot.timestamp }, { status: statusCode });
    }
    return NextResponse.json(snapshot, { status: statusCode });
  } catch (error) {
    return NextResponse.json(
      {
        status: 'down',
        timestamp: new Date().toISOString(),
        ...(user ? { error: error instanceof Error ? error.message : String(error) } : {}),
      },
      { status: 503 }
    );
  }
}
