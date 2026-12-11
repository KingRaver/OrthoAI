// app/api/profile/route.ts
// API endpoints for user profile management

import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getMemoryManager } from '@/app/lib/memory';
import { readJsonBody } from '@/app/lib/http/body';
import { profileRequest } from '@/app/lib/http/schemas';

/**
 * GET /api/profile
 * Fetch the user's profile
 */
export async function GET(request: Request) {
  const auth = await requireUser(request, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  try {
    const memory = getMemoryManager();
    const profile = memory.getUserProfile(auth.user.id);

    if (!profile) {
      return NextResponse.json({ profile: null }, { status: 200 });
    }

    // Parse the profile string into structured fields
    const profileObj: Record<string, string> = {};
    const lines = profile.profile.split('\n');

    for (const line of lines) {
      const colonIndex = line.indexOf(':');
      if (colonIndex > 0) {
        const key = line.substring(0, colonIndex).trim();
        const value = line.substring(colonIndex + 1).trim();
        profileObj[key] = value;
      }
    }

    return NextResponse.json({
      profile: profileObj,
      updated_at: profile.updated_at,
      embedding_status: profile.embedding_status,
    });
  } catch (error) {
    console.error('[API /profile GET] Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch profile' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/profile
 * Update the user's profile (requires consent)
 */
export async function POST(request: NextRequest) {
  const auth = await requireUser(request, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  try {
    const parsed = await readJsonBody(request, profileRequest);
    if (!parsed.ok) return parsed.response;
    const { profile, consent } = parsed.data;

    if (!consent) {
      return NextResponse.json(
        { error: 'Profile consent required' },
        { status: 403 }
      );
    }

    if (!profile) {
      return NextResponse.json(
        { error: 'Invalid profile data' },
        { status: 400 }
      );
    }

    const memory = getMemoryManager();
    await memory.saveUserProfile(auth.user.id, profile, consent);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[API /profile POST] Error:', error);
    return NextResponse.json(
      { error: 'Failed to save profile' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/profile
 * Clear the user's profile
 */
export async function DELETE(request: Request) {
  const auth = await requireUser(request, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  try {
    const memory = getMemoryManager();
    const result = await memory.clearUserProfile(auth.user.id);

    if (!result.complete) {
      // R1-11: the saved profile is gone, but its search copy is not. Say so.
      return NextResponse.json(
        {
          success: false,
          error:
            'Your profile was deleted, but its search copy could not be removed yet. It will be retried until it succeeds.',
          detail: result.error,
          pending: true,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[API /profile DELETE] Error:', error);
    return NextResponse.json(
      { error: 'Failed to clear profile' },
      { status: 500 }
    );
  }
}
