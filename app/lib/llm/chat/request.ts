// R02-L3: request parsing for /api/llm.

import { NextRequest, NextResponse } from 'next/server';
import { parseBody } from '@/app/lib/http/body';
import { llmRequest } from '@/app/lib/http/schemas';
import { parseInteractionMode } from '@/app/lib/domain/modeDefinitions';
import { getDefaultModel } from '@/app/lib/llm/config';

/**
 * Reads and checks the body (R02-M1) before anything is saved, searched or sent to a model.
 * Returns the request with its defaults filled in, or the reply that refuses it.
 */
export async function parseChatRequest(req: NextRequest) {
  const rawBody: unknown = await req.json().catch(() => null);
  const sentConversationId = (rawBody as { conversationId?: unknown } | null)?.conversationId;
  const checked = parseBody(rawBody, llmRequest, {
    conversationId: typeof sentConversationId === 'string' ? sentConversationId : null,
  });
  if (!checked.ok) return { ok: false as const, response: checked.response };
  const body = checked.data;
  const {
    model = getDefaultModel(),
    messages,
    stream = true,
    enableTools = false,
    conversationId = null,
    useMemory = true,
    memoryPreferences,
    filePath, // Optional: file path for domain detection
    manualModeOverride: rawManualModeOverride, // Optional: user-selected mode, checked below against the modes the app defines
    caseId, // Optional: patient case ID for context injection
    researchMode = false, // Optional: enables remote evidence refresh (PubMed/Cochrane)
    researchApproved = false, // R1-51: the operator approved sending the medical terms of the question (once per session)
  } = body;

  // R02-M3: the mode picks one of the app's own mode definitions. A value that is not one of them is
  // refused before anything is saved or sent to a model; before, it crashed the request with a 500.
  const manualModeOverride = parseInteractionMode(rawManualModeOverride);
  if (manualModeOverride === null) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Unknown mode.', conversationId: typeof conversationId === 'string' ? conversationId : null },
        { status: 400 }
      ),
    };
  }

  return {
    ok: true as const,
    request: {
      model,
      messages,
      /** The reply format the caller asked for; a caller that says nothing gets a stream. */
      stream,
      /** R1-29: a workflow is streamed as events only when the client asks for it explicitly. */
      wantsEventStream: body.stream === true,
      noStore: body.noStore === true,
      enableTools,
      conversationId,
      useMemory,
      memoryPreferences,
      filePath,
      manualModeOverride,
      caseId,
      researchMode,
      researchApproved,
    },
  };
}

export type ChatRequest = Extract<Awaited<ReturnType<typeof parseChatRequest>>, { ok: true }>['request'];
