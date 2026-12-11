// The chat endpoint. This file checks who is asking and runs the steps in order; the steps themselves
// are in `app/lib/llm/chat/` (R02-L3):
//   request.ts      read and check the body
//   context.ts      system prompt, retrieved background and the messages to send
//   workflow.ts     the multi-model workflow branch
//   streaming.ts    one model, streamed
//   toolLoop.ts     one model with tools, as one JSON reply
//   persistence.ts  saving messages and recording outcomes

import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/app/lib/auth/guard';
import { validateChatScope } from '@/app/lib/cases/scope';
import { buildModelMessages, buildStandingInstructions, gatherContextBlocks } from '@/app/lib/llm/chat/context';
import { describeFailure, newModeInteractionId, saveUserMessage } from '@/app/lib/llm/chat/persistence';
import { parseChatRequest, type ChatRequest } from '@/app/lib/llm/chat/request';
import { streamSingleModel } from '@/app/lib/llm/chat/streaming';
import { runSingleModel } from '@/app/lib/llm/chat/toolLoop';
import { DEBUG_METRICS, type ChatTurn, type FailureContext } from '@/app/lib/llm/chat/turn';
import { isWorkflow, modelsCalled, runWorkflow, streamWorkflow } from '@/app/lib/llm/chat/workflow';
import { prepareHistory } from '@/app/lib/llm/history';
import { ModelCallCancelledError } from '@/app/lib/llm/timeout';
import { noteChatActivity } from '@/app/lib/learning/scheduler';
import { getMemoryManager, getStorage } from '@/app/lib/memory';
import { resolveMemoryPreferences } from '@/app/lib/memory/preferences';
import { strategyManager } from '@/app/lib/strategy/manager';
import { beginTrackedRequest, isShuttingDown } from '@/app/lib/system/shutdownRegistry';

export const runtime = 'nodejs'; // Required for SQLite/Chroma
export const maxDuration = 3600; // 60 minutes max for complex queries (local dev - Vercel limit is 300s, but we need more time for chain workflows)

/**
 * Auto-selects the model and its settings. If the strategy fails, the requested values stand.
 */
async function chooseStrategy(request: ChatRequest, failure: FailureContext) {
  failure.strategyStartTime = Date.now();
  try {
    console.log('[Strategy] Executing combined workflow strategy');

    const decision = await strategyManager.executeStrategy(
      'workflow',
      {
        userMessage: request.messages[request.messages.length - 1]?.content || '',
        conversationHistory: prepareHistory(request.messages, 10),
        manualModeOverride: request.manualModeOverride,
        manualModelOverride: request.model,
        conversationId: failure.conversationId ?? undefined
      },
      { recordDecision: !request.noStore }
    );

    console.log(`[Strategy] Decision made in ${Date.now() - failure.strategyStartTime}ms:`, {
      model: decision.selectedModel,
      reasoning: decision.reasoning,
      confidence: decision.confidence,
      complexityScore: decision.complexityScore
    });
    failure.strategyDecision = decision;
  } catch (error) {
    console.error('[Strategy] Error executing strategy:', error);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  noteChatActivity(); // the loop never starts while a chat is going on
  const completeRequest = beginTrackedRequest();
  // R1-29: Cancel. The client closing the connection aborts every model request this request opened.
  const abort = new AbortController();
  req.signal.addEventListener('abort', () => abort.abort(), { once: true });
  // A streamed reply finishes after POST returns; the request stays tracked until the stream ends.
  let completionDeferred = false;
  // Declared outside the try block so error replies can carry the conversation (R1-08) and any red flags.
  const failure: FailureContext = {
    noStore: false,
    conversationId: null,
    redFlagBlock: '',
    strategyDecision: null,
    strategyStartTime: Date.now(),
  };

  try {
    if (isShuttingDown()) {
      return NextResponse.json(
        { error: 'Service is shutting down. Please retry shortly.' },
        { status: 503 }
      );
    }

    const parsed = await parseChatRequest(req);
    if (!parsed.ok) return parsed.response;
    const request = parsed.request;
    const { noStore, caseId, conversationId, messages } = request;
    failure.noStore = noStore;

    const memory = getMemoryManager();
    await memory.initialize();
    if (DEBUG_METRICS) {
      const depths = memory.getQueueDepths();
      console.log(`[Metrics] Memory queue depth: embeddings=${depths.embeddings} summaries=${depths.summaries}`);
    }
    // R02-M2: this request's memory settings. They are passed along and never stored.
    const memorySettings = resolveMemoryPreferences(getStorage(), noStore ? undefined : request.memoryPreferences);

    // R1-04: refuse a patient/conversation mismatch before anything is saved,
    // searched or sent to a model.
    failure.conversationId = noStore ? null : conversationId;
    const scope = validateChatScope(auth.user.id, caseId, conversationId);
    if (!scope.ok) {
      return NextResponse.json(
        { error: scope.error, conversationId: conversationId ?? null },
        { status: scope.status }
      );
    }

    // Create conversation if needed. R1-03: conversation, owner and link are one transaction.
    if (!noStore && !failure.conversationId) {
      failure.conversationId = memory.createConversation(
        `Chat - ${new Date().toLocaleString()}`,
        request.model,
        caseId || null,
        auth.user.id
      ).id;
    }

    const { llmContext, redFlags, redFlagBlock, basePrompt } = await buildStandingInstructions(request);
    failure.redFlagBlock = redFlagBlock;

    await chooseStrategy(request, failure);
    const decision = failure.strategyDecision;
    const model = decision?.selectedModel ?? request.model;
    const maxTokens = decision?.maxTokens ?? llmContext.maxTokens;
    // R02-M3: the user's Tools toggle gates tools; the strategy can only allow them, never force them on.
    const enableTools = !noStore && request.enableTools && (decision?.enableTools ?? true);
    const workflow = isWorkflow(decision);

    const { blocks, research } = await gatherContextBlocks(
      { userId: auth.user.id, noStore, conversationId: failure.conversationId, memory, memorySettings },
      request,
      scope.patientCase,
      llmContext.mode
    );
    const prompt = await buildModelMessages({
      userId: auth.user.id,
      question: messages[messages.length - 1]?.content || '',
      basePrompt,
      blocks,
      history: messages,
      models: modelsCalled(decision, model),
      maxTokens,
    });

    // The same object as `failure`, so that anything that goes wrong from here is reported with it.
    const turn: ChatTurn = Object.assign(failure, {
      userId: auth.user.id,
      memory,
      memorySettings,
      question: messages[messages.length - 1]?.content || '',
      messages: prompt.messages,
      model,
      temperature: decision?.temperature ?? llmContext.temperature,
      maxTokens,
      enableTools,
      redFlags,
      contextNote: prompt.contextNote,
      lessonsUsed: prompt.lessonsUsed,
      research,
      modeUsed: request.manualModeOverride || llmContext.mode || 'auto',
      modeInteractionId: newModeInteractionId(),
      abort,
    });

    if (messages[messages.length - 1]?.role === 'user') await saveUserMessage(turn);

    if (workflow && request.wantsEventStream) {
      completionDeferred = true;
      return streamWorkflow(turn, completeRequest);
    }

    if (workflow) {
      try {
        return NextResponse.json(await runWorkflow(turn, { signal: abort.signal }));
      } catch (error) {
        if (abort.signal.aborted || error instanceof ModelCallCancelledError) {
          return NextResponse.json({ error: 'The request was cancelled.', conversationId: turn.conversationId }, { status: 499 });
        }
        console.error('[Workflow] Error executing workflow:', error);
        // Fall through to normal single-model execution
      }
    }

    // A workflow that failed falls back to one JSON reply, never a raw model stream.
    if (!workflow && request.stream) {
      return await streamSingleModel(turn);
    }

    return NextResponse.json(await runSingleModel(turn));
  } catch (error: unknown) {
    console.error('[LLM API] Error:', error);
    const described = await describeFailure(error, failure);
    return NextResponse.json(
      { error: described.message, redFlagBlock: failure.redFlagBlock, conversationId: failure.conversationId },
      { status: described.status }
    );
  } finally {
    if (!completionDeferred) completeRequest();
  }
}
