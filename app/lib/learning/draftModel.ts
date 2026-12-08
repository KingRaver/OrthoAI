/**
 * The call to the local drafting model (R1-42 layer 1; PRIVATE_LEARNING O4: Qwen3.5-9B Q4, `getLessonDraftingModel`).
 * The server is asked to hold the model to the lesson's JSON schema while it writes (`response_format`), with the settings of the M22
 * drafting test: temperature 0.2, top_p 0.85, no thinking. Everything stays on this computer; the text is never logged.
 */
import { getLessonDraftingModel, getLlmApiKey, getLlmChatUrlForModel } from '@/app/lib/llm/config';

export type DraftCaller = (prompt: string, schema: Record<string, unknown>) => Promise<string>;

export function getLocalLearningChatUrl(model: string): URL {
  const url = new URL(getLlmChatUrlForModel(model));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid learning model endpoint.');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  if (url.hostname !== '127.0.0.1' && url.hostname !== '[::1]') {
    throw new Error('The learning model endpoint must use loopback.');
  }
  return url;
}

export function makeDraftCaller(model: string = getLessonDraftingModel(), fetchImpl: typeof fetch = fetch, timeoutMs = 10 * 60 * 1000): DraftCaller {
  return async (prompt, schema) => {
    const response = await fetchImpl(getLocalLearningChatUrl(model), {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getLlmApiKey()}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        top_p: 0.85,
        max_tokens: 1200,
        stream: false,
        response_format: { type: 'json_schema', json_schema: { name: 'lesson', schema } },
        chat_template_kwargs: { enable_thinking: false },
      }),
    });
    if (!response.ok) throw new Error(`The drafting model answered ${response.status}.`);
    const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('The drafting model gave no text.');
    return content;
  };
}
