// R02-L3: the streaming branch of /api/llm: one model, passed through to the caller as it writes.
// R02-L4: it runs tools too, with the same settings, tools and limit as the JSON path (toolLoop.ts).

import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';
import { getLlmApiKey, getLlmChatUrlForModel, getLlmRequestTimeoutMs } from '@/app/lib/llm/config';
import { fitRequestToModel } from '@/app/lib/llm/contextSize';
import { runWithModelFallback } from '@/app/lib/llm/resilience';
import { readChatStream } from '@/app/lib/llm/sse';
import { logger } from '@/app/lib/system/logger';
import { executeTools, getTools } from '@/app/lib/tools';
import { describeFailure, logAnswered, recordModeInteraction, saveAnswer } from './persistence';
import { MAX_TOOL_LOOPS, TOP_P, toolCallFromText } from './toolLoop';
import { DEBUG_METRICS, type ChatTurn } from './turn';

async function openModelStream(turn: ChatTurn): Promise<Response> {
  const { model: selectedModel, result: response } = await runWithModelFallback(
    turn.model,
    async (candidateModel) => {
      // R1-27: the reply limit is lowered to what is left after the prompt, and logged.
      const fit = await fitRequestToModel(candidateModel, turn.messages, turn.maxTokens);
      const body = {
        model: candidateModel,
        messages: turn.messages,
        temperature: turn.temperature,
        top_p: TOP_P,
        max_tokens: fit.maxTokens,
        stream: true,
        ...(turn.enableTools ? { tools: getTools(), tool_choice: 'auto' as const } : {}),
      };

      // Undici is configured globally in instrumentation.ts with bounded timeouts
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), getLlmRequestTimeoutMs());
      if (turn.abort.signal.aborted) controller.abort();
      turn.abort.signal.addEventListener('abort', () => controller.abort(), { once: true });

      try {
        const candidateResponse = await fetch(getLlmChatUrlForModel(candidateModel), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${getLlmApiKey()}`,
            'Connection': 'keep-alive'
          },
          body: JSON.stringify(body),
          signal: controller.signal
        });

        if (!candidateResponse.ok) {
          const error = await candidateResponse.text();
          throw new Error(`LLM server error: ${candidateResponse.status} - ${error}`);
        }

        return candidateResponse;
      } finally {
        clearTimeout(timeoutId);
      }
    }
  );

  if (selectedModel !== turn.model) {
    logger.warn('Streaming fallback model selected', {
      requestedModel: turn.model,
      selectedModel,
    }, 'llm-route');
    turn.model = selectedModel;
  }
  return response;
}

/**
 * True while the text so far could still turn out to be a tool call written as text
 * (see toolCallFromText), so it must not be shown yet.
 */
function mayBeToolCall(text: string): boolean {
  const start = text.trimStart();
  return start.startsWith('{') || start.startsWith('```json') || '```json'.startsWith(start);
}

/** Streams one model's answer, running any tools it asks for, then saves it and records the outcome. */
export async function streamSingleModel(turn: ChatTurn): Promise<Response> {
  const llmRequestStart = Date.now();
  // The model is asked before the reply starts, so a model that cannot be reached gets a proper status.
  const firstResponse = await openModelStream(turn);
  const decision = turn.strategyDecision;
  // For streaming, collect the response and save to memory after
  let fullContent = '';

  return new Response(
    new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        const send = (event: Record<string, unknown>) =>
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

        /** Passes one model reply on to the caller and returns the tool calls it asked for. */
        const relay = async (response: Response): Promise<{ text: string; toolCalls: ChatCompletionMessageFunctionToolCall[]; fromText: boolean }> => {
          let seen = '';
          let held: Array<{ delta: string; line: string }> | null = turn.enableTools ? [] : null;
          const forward = ({ delta, line }: { delta: string; line: string }) => {
            fullContent += delta;
            controller.enqueue(encoder.encode(line + '\n'));
          };
          const release = () => {
            held?.forEach(forward);
            held = null;
          };

          const { text, toolCalls } = await readChatStream(response, (delta, line) => {
            seen += delta;
            if (!held) return forward({ delta, line });
            held.push({ delta, line });
            if (!mayBeToolCall(seen)) release();
          });

          if (turn.enableTools && toolCalls.length === 0 && held) {
            const call = toolCallFromText(text);
            if (call) return { text: '', toolCalls: [call], fromText: true };
          }
          release();
          return { text, toolCalls, fromText: false };
        };

        try {
          // Send metadata first for frontend feedback tracking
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
            modelUsed: turn.model,
            contextNote: turn.contextNote,
            lessonsUsed: turn.lessonsUsed,
            research: turn.research
          });

          if (turn.redFlagBlock) {
            fullContent = turn.redFlagBlock;
            send({ choices: [{ delta: { content: turn.redFlagBlock } }] });
          }

          let reply = await relay(firstResponse);
          for (let loop = 1; turn.enableTools && reply.toolCalls.length > 0; loop++) {
            if (loop > MAX_TOOL_LOOPS) {
              throw new Error('Max tool loop iterations reached');
            }
            turn.messages.push({
              role: 'assistant',
              content: reply.fromText ? null : reply.text || null,
              tool_calls: reply.toolCalls,
            });
            await executeTools(reply.toolCalls, turn.messages);
            reply = await relay(await openModelStream(turn));
          }

          const responseTime = Date.now() - turn.strategyStartTime;
          if (fullContent) await saveAnswer(turn, fullContent, turn.model);
          await logAnswered(turn, responseTime, fullContent.length / 4); // Rough estimate
          await recordModeInteraction(turn, turn.model, responseTime, Math.max(1, Math.ceil(fullContent.length / 4)));

          if (DEBUG_METRICS) {
            console.log(`[Metrics] LLM streaming latency: ${Date.now() - llmRequestStart}ms`);
          }

          controller.close();
        } catch (error) {
          console.error('[Stream] Error:', error);
          if (turn.redFlagBlock) {
            const failure = await describeFailure(error, turn);
            send({ type: 'error', error: failure.message, redFlagBlock: turn.redFlagBlock, conversationId: turn.conversationId });
            controller.close();
          } else {
            controller.error(error);
          }
        }
      },
      cancel() {
        turn.abort.abort();
      },
    }),
    {
      headers: { 'Content-Type': 'text/event-stream' },
    }
  );
}
