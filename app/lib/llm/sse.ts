// app/lib/llm/sse.ts
// R1-29: read an OpenAI-style streamed chat reply from llama-server.

export interface ChatStreamResult {
  text: string;
  /** From the last chunk's usage block, when the server sends one. */
  totalTokens: number | null;
}

/**
 * Reads `data: {...}` lines until `[DONE]` or the end of the body, calling onDelta for each piece of
 * answer text. Lines that are not valid JSON are skipped. Reading stops with an error if the request
 * is aborted (the reader rejects).
 */
export async function readChatStream(
  response: Response,
  onDelta: (delta: string) => void
): Promise<ChatStreamResult> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The model server sent no response body.');

  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let totalTokens: number | null = null;

  const handleLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return false;
    const data = line.slice(5).trim();
    if (data === '[DONE]') return true;
    try {
      const json = JSON.parse(data) as {
        choices?: Array<{ delta?: { content?: string | null } }>;
        usage?: { total_tokens?: number | null } | null;
      };
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) {
        text += delta;
        onDelta(delta);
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

  return { text, totalTokens };
}
