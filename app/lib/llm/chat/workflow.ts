// R02-L3: the workflow branch of /api/llm (ensemble draft and chain refinement).

import { ModelCallCancelledError } from '@/app/lib/llm/timeout';
import type { StrategyDecision } from '@/app/lib/strategy/types';
import type { WorkflowEvent, WorkflowRunOptions } from '@/app/lib/strategy/workflows/events';
import { describeFailure, logAnswered, recordModeInteraction, saveAnswer } from './persistence';
import { runSingleModel } from './toolLoop';
import { DEBUG_METRICS, type ChatTurn } from './turn';

export function isWorkflow(decision: StrategyDecision | null): boolean {
  return Boolean(decision && (decision.modelChain?.enabled || decision.ensembleConfig?.enabled));
}

/** Every model this request will call, so the prompt can be fitted to the smallest of them. */
export function modelsCalled(decision: StrategyDecision | null, singleModel: string): string[] {
  if (!decision || !isWorkflow(decision)) return [singleModel];
  return [
    ...(decision.ensembleConfig?.enabled ? decision.ensembleConfig.models : []),
    ...(decision.modelChain?.enabled ? decision.modelChain.steps.map(step => step.model) : []),
  ];
}

/**
 * Runs the workflow, saves the answer and records the outcome. Returns the reply as data so it
 * can be sent as one JSON reply or as the last event of a stream (R1-29).
 */
export async function runWorkflow(turn: ChatTurn, run: WorkflowRunOptions): Promise<Record<string, unknown>> {
  const decision = turn.strategyDecision;
  if (!decision) throw new Error('No workflow configured in decision');
  console.log('[Workflow] Executing multi-model workflow');

  const { MultiModelOrchestrator } = await import('@/app/lib/strategy/orchestrator');
  const workflowStart = Date.now();
  const result = await MultiModelOrchestrator.executeWorkflow(decision, turn.messages, turn.question, run);
  const responseTime = Date.now() - turn.strategyStartTime;
  if (DEBUG_METRICS) {
    console.log(`[Metrics] Workflow latency: ${Date.now() - workflowStart}ms`);
  }

  // A logging failure must never discard a finished answer or start a second model call (R1-13).
  await logAnswered(turn, responseTime, result.tokensUsed);

  // Notes for the reader: failed steps are named, never shown as an answer (R1-12).
  const failedSteps = 'chain' in result.workflowMetadata
    ? result.workflowMetadata.chain.failedSteps
    : 'failedSteps' in result.workflowMetadata
      ? result.workflowMetadata.failedSteps
      : [];
  let answerText = turn.redFlagBlock + result.response;
  if (failedSteps.length > 0) {
    answerText += `\n\n> Note: some checks did not run (${failedSteps.map(step => step.role).join(', ')}).`;
  }

  // R1-13/R1-14: a failed save must not discard the answer or trigger a second
  // model call. The answering model is saved, not the requested one.
  const answeringModel = result.answeringModel || decision.selectedModel;
  const saved = await saveAnswer(turn, answerText, answeringModel);

  await recordModeInteraction(turn, answeringModel, responseTime, result.tokensUsed);

  return {
    content: answerText,
    conversationId: turn.conversationId,
    model: answeringModel,
    strategy: decision.strategyName,
    saveWarning: saved ? undefined : 'This answer could not be saved to the conversation history.',
    contextNote: turn.contextNote,
    lessonsUsed: turn.lessonsUsed,
    research: turn.research,
    redFlags: turn.redFlags,
    workflowMetadata: result.workflowMetadata,
    decisionId: turn.noStore ? undefined : decision.id,
    modeInteractionId: turn.noStore ? undefined : turn.modeInteractionId,
    metadata: {
      detectedTheme: decision.metadata?.detectedTheme,
      complexityScore: decision.complexityScore,
      temperature: turn.temperature,
      maxTokens: turn.maxTokens
    },
    modeUsed: turn.modeUsed,
  };
}

/**
 * R1-29 (D8): progress and text are sent as events while the workflow runs. The last event
 * carries the finished answer, which is exactly what was saved. If the workflow fails, a single
 * model answers instead. `onDone` is called when the stream ends.
 */
export function streamWorkflow(turn: ChatTurn, onDone: () => void): Response {
  const encoder = new TextEncoder();
  const decision = turn.strategyDecision;
  return new Response(
    new ReadableStream({
      async start(controller) {
        const send = (event: Record<string, unknown>) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          } catch {
            // the reader has gone
          }
        };
        try {
          send({
            type: 'metadata',
            decisionId: turn.noStore ? undefined : decision?.id,
            modeInteractionId: turn.noStore ? undefined : turn.modeInteractionId,
            modeUsed: turn.modeUsed,
            conversationId: turn.conversationId,
            theme: decision?.metadata?.detectedTheme,
            complexity: decision?.complexityScore,
            temperature: turn.temperature,
            maxTokens: turn.maxTokens,
            modelUsed: decision?.selectedModel,
            contextNote: turn.contextNote,
            lessonsUsed: turn.lessonsUsed,
            research: turn.research,
          });

          if (turn.redFlagBlock) send({ type: 'text', delta: turn.redFlagBlock });
          let payload: Record<string, unknown>;
          try {
            payload = await runWorkflow(turn, {
              signal: turn.abort.signal,
              streamText: true,
              onEvent: (event: WorkflowEvent) => send(event),
            });
          } catch (error) {
            if (turn.abort.signal.aborted || error instanceof ModelCallCancelledError) {
              // Cancel: the model requests are already stopped and no answer is saved.
              send({ type: 'cancelled', conversationId: turn.conversationId });
              return;
            }
            console.error('[Workflow] Error executing workflow:', error);
            send({ type: 'progress', phase: 'single-model fallback', model: turn.model, status: 'started' });
            payload = await runSingleModel(turn);
          }
          send({ type: 'final', ...payload });
        } catch (error) {
          if (turn.abort.signal.aborted) {
            send({ type: 'cancelled', conversationId: turn.conversationId });
          } else {
            const failure = await describeFailure(error, turn);
            send({ type: 'error', error: failure.message, redFlagBlock: turn.redFlagBlock, status: failure.status, conversationId: turn.conversationId });
          }
        } finally {
          try {
            controller.close();
          } catch {
            // already closed
          }
          onDone();
        }
      },
      cancel() {
        turn.abort.abort();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } }
  );
}
