// R02-L3: what a chat turn writes down: messages, strategy outcomes and mode interactions.
// A failure to record never discards a finished answer (R1-13).

import { modeAnalytics } from '@/app/lib/domain/modeAnalytics';
import { ContextTooSmallError } from '@/app/lib/llm/contextSize';
import { mapLlmErrorToUserMessage } from '@/app/lib/llm/resilience';
import { getStorage } from '@/app/lib/memory';
import { strategyManager } from '@/app/lib/strategy/manager';
import { logger } from '@/app/lib/system/logger';
import type { ChatTurn, FailureContext } from './turn';

export function newModeInteractionId(): string {
  return `mode_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function saveUserMessage(turn: ChatTurn): Promise<void> {
  if (!turn.conversationId) return;
  try {
    await turn.memory.saveMessage(turn.conversationId, 'user', turn.question, undefined, turn.memorySettings);
  } catch (error) {
    console.warn('[Memory] Error saving user message:', error);
  }
}

/** Saves the answer under the model that wrote it (R1-14). Returns false if it could not be saved. */
export async function saveAnswer(turn: ChatTurn, answer: string, model: string): Promise<boolean> {
  if (!turn.conversationId) return true;
  try {
    await turn.memory.saveMessage(turn.conversationId, 'assistant', answer, { model_used: model }, turn.memorySettings);
    return true;
  } catch (error) {
    logger.warn('Answer could not be saved', {
      conversationId: turn.conversationId,
      error: error instanceof Error ? error.message : String(error),
    }, 'llm-route');
    return false;
  }
}

export async function logAnswered(turn: ChatTurn, responseTime: number, tokensUsed: number): Promise<void> {
  if (turn.noStore || !turn.strategyDecision?.id) return;
  try {
    await strategyManager.logOutcome(turn.strategyDecision.id, {
      decisionId: turn.strategyDecision.id,
      responseTime,
      tokensUsed,
      errorOccurred: false,
      retryCount: 0
    });
  } catch (error) {
    console.warn('[Strategy] Error logging outcome:', error);
  }
}

export async function recordModeInteraction(turn: ChatTurn, modelUsed: string, responseTime: number, tokensUsed: number): Promise<void> {
  try {
    // A no-store turn has no saved conversation. Recheck ownership at completion
    // so a chat deleted while the model was running also produces no mode record.
    const owner = getStorage().getConversationOwnership(turn.noStore ? null : turn.conversationId);
    if (owner?.ownerUserId !== turn.userId) return;

    await modeAnalytics.logInteraction({
      id: turn.modeInteractionId,
      mode: turn.modeUsed,
      modelUsed,
      responseTime,
      tokensUsed,
    });
  } catch (error) {
    console.warn('[ModeAnalytics] Error recording interaction:', error);
  }
}

/**
 * What to tell the reader when a request failed, and the status to use. Also records the failed outcome
 * when a strategy decision had been made. Used for JSON replies and for a stream's error event.
 */
export async function describeFailure(
  error: unknown,
  turn: FailureContext
): Promise<{ message: string; status: number }> {
  const decision = turn.noStore ? null : turn.strategyDecision;
  // Log error outcome if strategy was used
  if (decision) {
    try {
      await strategyManager.logOutcome(decision.id, {
        decisionId: decision.id,
        responseTime: Date.now() - turn.strategyStartTime,
        tokensUsed: 0,
        errorOccurred: true,
        retryCount: 0
      });
    } catch (logError) {
      console.warn('[Strategy] Error logging failed outcome:', logError);
    }
  }

  // R1-27: text that cannot fit the model is refused with its own message, not a generic failure.
  if (error instanceof ContextTooSmallError) {
    return { message: error.message, status: 413 };
  }

  const message = mapLlmErrorToUserMessage(error);
  const lower = message.toLowerCase();
  const status = lower.includes('temporarily unavailable') || lower.includes('all configured models')
    ? 503
    : 500;
  return { message, status };
}
