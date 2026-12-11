// app/lib/llm/sse.ts
// R1-29: read an OpenAI-style streamed chat reply from llama-server.

import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';

export interface ChatStreamResult {
  text: string;
  /** Tool calls the model asked for, put back together from their pieces. */
  toolCalls: ChatCompletionMessageFunctionToolCall[];
  /** From the last chunk's usage block, when the server sends one. */
  totalTokens: number | null;
}

/**
 * Reads `data: {...}` lines until `[DONE]` or the end of the body, calling onDelta for each piece of
 * answer text and the line it arrived on. Lines that are not valid JSON are skipped. Reading stops with an error if the request
 * is aborted (the reader rejects).
 */
export async function readChatStream(
  response: Response,
  onDelta: (delta: string, line: string) => void
): Promise<ChatStreamResult> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The model server sent no response body.');

  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let totalTokens: number | null = null;
  // A call arrives in pieces: the id and name first, then the arguments a few characters at a time.
  const calls = new Map<number, { id: string; name: string; arguments: string }>();

  const handleLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return false;
    const data = line.slice(5).trim();
    if (data === '[DONE]') return true;
    try {
      const json = JSON.parse(data) as {
        choices?: Array<{
          delta?: {
            content?: string | null;
            tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> | null;
          };
        }>;
        usage?: { total_tokens?: number | null } | null;
      };
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) {
        text += delta;
        onDelta(delta, line);
      }
      for (const piece of json.choices?.[0]?.delta?.tool_calls ?? []) {
        const index = piece.index ?? 0;
        const call = calls.get(index) ?? { id: '', name: '', arguments: '' };
        if (piece.id) call.id = piece.id;
        call.name += piece.function?.name ?? '';
        call.arguments += piece.function?.arguments ?? '';
        calls.set(index, call);
      }
      if (typeof json.usage?.total_tokens === 'number') totalTokens = json.usage.total_tokens;
    } catch {
      // not JSON, skip
    }
    return false;
  };

  try {
    let finished = false;
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (buffer + decoder.decode(value, { stream: true })).split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (handleLine(line)) {
          finished = true;
          break;
        }
      }
    }
    if (!finished && buffer) handleLine(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }

  const toolCalls = [...calls.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, call]): ChatCompletionMessageFunctionToolCall => ({
      id: call.id || `call_${Date.now()}_${index}`,
      type: 'function',
      function: { name: call.name, arguments: call.arguments },
    }));

  return { text, toolCalls, totalTokens };
}
