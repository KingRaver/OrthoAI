// @vitest-environment node
//
// REVIEW_02 R02-M4: "each request logs that prompt tokens plus max_tokens fit within that server's n_ctx".
// Chat requests are covered by F18e and F18h (review01.models.test.ts). This covers the background
// conversation summary, the other request the app sends to the chat model.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { estimateMessagesTokens, resetContextSizeCacheForTests } from '@/app/lib/llm/contextSize';

const SERVER_CONTEXT = 1500;

type SummaryBody = { max_tokens: number; messages: Array<{ role: 'system' | 'user'; content: string }> };

let env: Review01Env;
let memoryModule: typeof import('@/app/lib/memory');
let sent: SummaryBody[];

beforeAll(async () => {
  env = enterTempApp();
  process.env.SUMMARY_MODEL = 'gemma-4-e4b';
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  vi.spyOn(RAGManager.prototype, 'upsertConversationSummaryEmbedding').mockResolvedValue(undefined);
  await memoryModule.initializeStorage();

  resetContextSizeCacheForTests();
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/props')) return Response.json({ default_generation_settings: { n_ctx: SERVER_CONTEXT } });
      if (url.endsWith('/tokenize')) return new Response('', { status: 404 }); // the app estimates instead
      sent.push(JSON.parse(init?.body ?? '{}'));
      return Response.json({ choices: [{ message: { content: 'A short summary.' } }] });
    })
  );
});

afterAll(() => {
  delete process.env.SUMMARY_MODEL;
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('R02-M4: the summary request fits the model', () => {
  it('leaves out the oldest messages until prompt plus reply fit, and logs the fit', async () => {
    const memory = memoryModule.getMemoryManager();
    memory.setProfileConsent('test-user', true);
    const chat = memory.createConversation('long chat', 'gemma-4-e4b', null, 'test-user');
    const storage = memoryModule.getStorage();
    for (let i = 0; i < 10; i += 1) {
      storage.saveMessage({
        id: `msg_${i}`,
        conversation_id: chat.id,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: `turn${i} ${'detail '.repeat(90)}`,
      });
      // The newest ten are picked by time, so the times have to differ.
      storage.getDatabase().prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(`2026-01-01 00:00:${10 + i}`, `msg_${i}`);
    }
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    await memory.generateConversationSummary(chat.id);

    expect(sent).toHaveLength(1);
    const [body] = sent;
    const prompt = body.messages[1].content;
    expect(prompt).toContain('turn9 ');
    expect(prompt).not.toContain('turn0 ');
    expect(estimateMessagesTokens(body.messages) + body.max_tokens).toBeLessThanOrEqual(SERVER_CONTEXT);

    const logged = info.mock.calls
      .map(call => JSON.parse(String(call[0])))
      .filter(line => line.component === 'llm-context')
      .pop();
    expect(logged.contextTokens).toBe(SERVER_CONTEXT);
    expect(logged.total).toBeLessThanOrEqual(SERVER_CONTEXT);
    expect(logged.maxTokens).toBe(body.max_tokens);
    expect(memory.getConversationSummary(chat.id)?.summary).toBe('A short summary.');
  });
});
