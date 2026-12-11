// @vitest-environment node
//
// REVIEW_02 R02-M10: /api/llm at the route level. Every way the route can reply carries the
// conversation ID; the answer is saved with the model that wrote it; Memory off and No-store do what
// they say; and a conversation cannot be used outside its owner and patient.
// The real route, the real OpenAI client and real storage run. The model is a small HTTP server here.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

vi.mock('@/app/lib/knowledge', () => ({ getKnowledgeManager: () => ({ search: async () => [] }) }));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({ searchEvidence: async () => [], searchReferenceItems: () => [] }),
}));

const MODEL = 'gemma-4-e4b';
const ANSWER = 'answer text';
const FAIL = 'make the model fail';

let server: http.Server;
let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let memoryModule: typeof import('@/app/lib/memory');
let search: ReturnType<typeof vi.spyOn>;
let workflow = false;
let counter = 0;

function startFakeModel(): Promise<number> {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (req.url?.endsWith('/props')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ default_generation_settings: { n_ctx: 16384 } }));
        return;
      }
      if (!req.url?.endsWith('/chat/completions')) {
        res.statusCode = 404;
        res.end('{}');
        return;
      }
      const text = Buffer.concat(chunks).toString();
      if (text.includes(FAIL)) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: { message: 'refused by the test model' } }));
        return;
      }
      if (JSON.parse(text).stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: ANSWER } }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: ANSWER } }],
          usage: { total_tokens: 5 },
        })
      );
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

async function ask(content: string, options: Record<string, unknown> = {}) {
  const response = await POST(
    new NextRequest('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, stream: false, useMemory: false, messages: [{ role: 'user', content }], ...options }),
    })
  );
  const streamed = response.headers.get('Content-Type')?.startsWith('text/event-stream') ?? false;
  const raw = await response.text();
  const events = streamed
    ? raw
        .split('\n')
        .filter(line => line.startsWith('data: ') && line !== 'data: [DONE]')
        .map(line => JSON.parse(line.slice(6)) as Record<string, unknown>)
    : [];
  const body = streamed ? events[0] : (JSON.parse(raw) as Record<string, unknown>);
  return { status: response.status, streamed, events, body };
}

const saved = (conversationId: unknown) =>
  memoryModule
    .getStorage()
    .getDatabase()
    .prepare('SELECT role, content, model_used FROM messages WHERE conversation_id = ? ORDER BY rowid')
    .all(conversationId) as Array<{ role: string; content: string; model_used: string | null }>;

const total = (table: 'conversations' | 'messages') =>
  (memoryModule.getStorage().getDatabase().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

beforeAll(async () => {
  const port = await startFakeModel();
  process.env.LLM_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.LLM_REQUEST_RETRIES = '0';
  process.env.LLM_FALLBACK_MODELS = MODEL;
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  search = vi.spyOn(memoryModule.MemoryManager.prototype, 'augmentWithMemory').mockImplementation(async query => ({
    original_query: query,
    retrieved_context: [],
    enhanced_system_prompt: '',
  }));
  await memoryModule.initializeStorage();

  const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
  const { strategyManager } = await import('@/app/lib/strategy/manager');
  vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async () => {
    counter += 1;
    const decision = {
      id: `dec_m10_${counter}`,
      strategyName: 'workflow',
      timestamp: new Date(),
      selectedModel: MODEL,
      temperature: 0.3,
      maxTokens: 1000,
      streaming: true,
      enableTools: false,
      maxToolLoops: 0,
      reasoning: 'test',
      confidence: 0.9,
      complexityScore: 50,
      metadata: {},
      ...(workflow ? { modelChain: { enabled: true, mergeStrategy: 'last', steps: [{ model: MODEL, role: 'draft' }] } } : {}),
    };
    await new StrategyAnalytics().logDecision(decision as never);
    return decision as never;
  });
  POST = (await import('@/app/api/llm/route')).POST;
});

afterAll(async () => {
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_REQUEST_RETRIES;
  delete process.env.LLM_FALLBACK_MODELS;
  await new Promise(resolve => server.close(resolve));
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  workflow = false;
  globalThis.__TEST_USER__ = undefined;
  search.mockClear();
});

describe.each([
  ['one model, one JSON reply', false, false],
  ['one model, streamed', false, true],
  ['workflow, one JSON reply', true, false],
  ['workflow, streamed', true, true],
])('R02-M10: %s', (_name, useWorkflow, stream) => {
  it('returns the conversation ID, keeps both turns in it, and records the answering model', async () => {
    workflow = useWorkflow;
    const first = await ask('First question', { stream });
    expect(first.status).toBe(200);
    expect(first.streamed).toBe(stream);
    const id = first.body.conversationId;
    expect(id).toEqual(expect.stringMatching(/^conv_/));
    if (!stream) expect(first.body.content).toBe(ANSWER);
    if (stream && useWorkflow) {
      expect(first.events.at(-1)).toMatchObject({ type: 'final', content: ANSWER, conversationId: id });
    }

    const second = await ask('Second question', { stream, conversationId: id });
    expect(second.body.conversationId).toBe(id);

    expect(saved(id)).toEqual([
      { role: 'user', content: 'First question', model_used: null },
      { role: 'assistant', content: ANSWER, model_used: MODEL },
      { role: 'user', content: 'Second question', model_used: null },
      { role: 'assistant', content: ANSWER, model_used: MODEL },
    ]);
  });
});

describe('R02-M10: replies that are not an answer', () => {
  it('a model failure still returns the conversation ID, so a retry reuses it', async () => {
    const first = await ask('A question');
    const failed = await ask(FAIL, { conversationId: first.body.conversationId });
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(failed.body.error).toEqual(expect.any(String));
    expect(failed.body.conversationId).toBe(first.body.conversationId);
  });

  it('a refused mode returns the conversation ID it was sent', async () => {
    const refused = await ask('A question', { manualModeOverride: 'not-a-mode', conversationId: 'conv_x' });
    expect(refused.status).toBe(400);
    expect(refused.body.conversationId).toBe('conv_x');
  });
});

describe('R02-M10: Memory off and No-store', () => {
  it('Memory off saves the chat and does not search memory', async () => {
    const result = await ask('Memory is off', { useMemory: false });
    expect(saved(result.body.conversationId).map(row => row.role)).toEqual(['user', 'assistant']);
    expect(search).not.toHaveBeenCalled();
  });

  it('Memory on searches within this conversation, for this user', async () => {
    const result = await ask('Memory is on', { useMemory: true });
    expect(search).toHaveBeenCalledOnce();
    expect(search.mock.calls[0].slice(2, 4)).toEqual([result.body.conversationId, 'test-user']);
  });

  it('No-store saves nothing and searches nothing', async () => {
    const before = [total('conversations'), total('messages')];
    const result = await ask('Do not keep this', { noStore: true, useMemory: true });
    expect(result.status).toBe(200);
    expect(result.body.conversationId).toBeNull();
    expect([total('conversations'), total('messages')]).toEqual(before);
    expect(search).not.toHaveBeenCalled();
  });
});

describe('R02-M10: a conversation stays with its owner and patient', () => {
  it('another user cannot continue it', async () => {
    const mine = await ask('Mine');
    const before = total('messages');
    globalThis.__TEST_USER__ = { id: 'someone-else', name: 'someone-else', role: 'clinician' };
    const theirs = await ask('Let me in', { conversationId: mine.body.conversationId });
    expect(theirs.status).toBe(404);
    expect(total('messages')).toBe(before);
  });

  it('cannot move between patients, or between a patient and no patient', async () => {
    const { getCaseManager } = await import('@/app/lib/cases');
    const a = getCaseManager().createCase('test-user', { title: 'Patient A' });
    const b = getCaseManager().createCase('test-user', { title: 'Patient B' });
    const forA = await ask('About A', { caseId: a.id });
    const general = await ask('About nobody');
    const before = total('messages');

    expect((await ask('x', { caseId: b.id, conversationId: forA.body.conversationId })).status).toBe(409);
    expect((await ask('x', { conversationId: forA.body.conversationId })).status).toBe(409);
    expect((await ask('x', { caseId: a.id, conversationId: general.body.conversationId })).status).toBe(409);
    expect(total('messages')).toBe(before);
  });
});
