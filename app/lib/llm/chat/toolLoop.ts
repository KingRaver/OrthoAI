// R02-L3: one model answering, running any tools it asks for, as one JSON reply.
// The streamed form of the same loop is in streaming.ts.

import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import type { ChatCompletionMessage, ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';
import { getLlmApiKey, getLlmBaseUrl, getLlmRequestTimeoutMs } from '@/app/lib/llm/config';
import { fitRequestToModel } from '@/app/lib/llm/contextSize';
import { runWithModelFallback } from '@/app/lib/llm/resilience';
import { logger } from '@/app/lib/system/logger';
import { executeTools, getTools } from '@/app/lib/tools';
import { logAnswered, recordModeInteraction, saveAnswer } from './persistence';
import { DEBUG_METRICS, type ChatTurn } from './turn';

export const MAX_TOOL_LOOPS = 5;
export const TOP_P = 0.85;

const openai = new OpenAI({
  baseURL: getLlmBaseUrl(),
  apiKey: getLlmApiKey(),
  timeout: getLlmRequestTimeoutMs(),
  maxRetries: 0
});

/**
 * Some local servers return a tool call as text content instead of `tool_calls`.
 * Returns the call if the content is one, otherwise null.
 */
export function toolCallFromText(content: string): ChatCompletionMessageFunctionToolCall | null {
  const text = content.trim();
  const looksLikeCall = (text.startsWith('{') || text.startsWith('```json')) && text.includes('"name"');
  if (!looksLikeCall) return null;
  try {
    // Extract JSON from code blocks if present
    const fenced = text.startsWith('```') ? text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/) : null;
    const parsed = JSON.parse(fenced ? fenced[1] : text);
    if (!parsed.name || !parsed.arguments) return null;
    console.log('[Tool Workaround] Detected tool call in content:', parsed.name);
    return {
      id: `call_${Date.now()}`,
      type: 'function',
      function: { name: parsed.name, arguments: JSON.stringify(parsed.arguments) }
    };
  } catch (error) {
    // Not a valid tool call JSON, treat as normal content
    console.log('[Tool Workaround] Content is not a valid tool call:', error);
    return null;
  }
}

/** Runs the single model for this turn, saves the answer and returns the reply as data. */
export async function runSingleModel(turn: ChatTurn): Promise<Record<string, unknown>> {
  const llmRequestStart = Date.now();
  const messages: ChatCompletionMessageParam[] = turn.messages;

  // R02-L4: every call, including those after a tool has run, keeps the same settings and tools.
  const call = async () => {
    const result = await runWithModelFallback(
      turn.model,
      async (candidateModel) => {
        const fit = await fitRequestToModel(candidateModel, messages, turn.maxTokens);
        return openai.chat.completions.create({
          model: candidateModel,
          messages,
          temperature: turn.temperature,
          top_p: TOP_P,
          max_tokens: fit.maxTokens,
          stream: false,
          tools: turn.enableTools ? getTools() : undefined,
          tool_choice: turn.enableTools ? 'auto' : undefined,
        }, { signal: turn.abort.signal });
      }
    );
    if (result.model !== turn.model) {
      logger.warn('Non-streaming fallback model selected', {
        requestedModel: turn.model,
        selectedModel: result.model,
      }, 'llm-route');
      turn.model = result.model;
    }
    return result.result;
  };

  let completion = await call();

  // Tool looping with OpenAI SDK
  for (let loop = 1; turn.enableTools; loop++) {
    const message: ChatCompletionMessage = completion.choices[0].message;
    const requested = message.tool_calls?.filter(
      (toolCall): toolCall is ChatCompletionMessageFunctionToolCall => toolCall.type === 'function'
    ) ?? [];
    const fromText = !message.tool_calls?.length && typeof message.content === 'string'
      ? toolCallFromText(message.content)
      : null;
    if (!message.tool_calls?.length && !fromText) break;
    if (loop > MAX_TOOL_LOOPS) {
      throw new Error('Max tool loop iterations reached');
    }

    // A call found in the text is rewritten into the proper format, without the text.
    messages.push(fromText ? { role: 'assistant', content: null, tool_calls: [fromText] } : message as ChatCompletionMessageParam);
    await executeTools(fromText ? [fromText] : requested, messages);

    // Make another call with the updated messages
    completion = await call();
  }

  const responseTime = Date.now() - turn.strategyStartTime;
  const assistantMessage = turn.redFlagBlock + (completion.choices[0].message.content || '');
  if (DEBUG_METRICS) {
    console.log(`[Metrics] LLM latency: ${Date.now() - llmRequestStart}ms`);
  }

  await saveAnswer(turn, assistantMessage, turn.model);
  const tokensUsed = completion.usage?.total_tokens || Math.max(1, Math.ceil(assistantMessage.length / 4));
  await logAnswered(turn, responseTime, tokensUsed);
  await recordModeInteraction(turn, turn.model, responseTime, tokensUsed);

  // The reply carries the conversation, the model that answered, the decision ID and learning metadata
  return {
    ...completion.choices[0].message,
    content: assistantMessage,
    redFlags: turn.redFlags,
    conversationId: turn.conversationId,
    autoSelectedModel: turn.model,
    decisionId: turn.noStore ? undefined : turn.strategyDecision?.id,
    modeInteractionId: turn.noStore ? undefined : turn.modeInteractionId,
    contextNote: turn.contextNote,
    lessonsUsed: turn.lessonsUsed,
    research: turn.research,
    metadata: turn.strategyDecision ? {
      detectedTheme: turn.strategyDecision.metadata?.detectedTheme as string | undefined,
      complexityScore: turn.strategyDecision.complexityScore,
      temperature: turn.temperature,
      maxTokens: turn.maxTokens
    } : undefined,
    modeUsed: turn.modeUsed
  };
}
