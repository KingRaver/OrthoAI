// @vitest-environment node
//
// REVIEW_01 Phase 4 (R1-29, D8): streaming, tests F20.
// Real route, real orchestrator, real chain, real storage. Only the HTTP calls to the model servers are replaced.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

vi.mock('@/app/lib/knowledge', () => ({
  getKnowledgeManager: () => ({ search: async () => [] }),
}));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({
    searchEvidence: async () => [],
    searchReferenceItems: () => [],
  }),
}));

type StreamEvent = Record<string, unknown> & { type: string };

let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let memoryModule: typeof import('@/app/lib/memory');
let StrategyAnalyticsClass: typeof import('@/app/lib/strategy/analytics/tracker').StrategyAnalytics;
let strategySpy: ReturnType<typeof vi.spyOn>;
let counter = 0;

// How the fake model servers behave in the current test.
let failingRoles: Set<string>;
let hangRole: string | null;
let upstream: Array<{ role: string; stream: boolean; signal?: AbortSignal }>;

const ROLE_MARKERS: Record<string, string> = {
  draft: 'DRAFT MODE',
  refine: 'REFINE MODE',
  review: 'EXPERT REVIEW MODE',
};

function sseBody(pieces: string[]): Response {
  const encoder = new TextEncoder();
  const lines = [
    ...pieces.map(piece => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`),
    `data: ${JSON.stringify({ choices: [], usage: { total_tokens: 42 } })}\n\n`,
    'data: [DONE]\n\n',
  ];
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const line of lines) controller.enqueue(encoder.encode(line));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

function stubModelServers() {
  upstream = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string; signal?: AbortSignal }) => {
      if (url.endsWith('/props')) throw new TypeError('no props in this test');
      if (!url.endsWith('/chat/completions')) {
        return { ok: true, status: 200, json: async () => ({}), text: async () => '' } as unknown as Response;
      }
      const body = JSON.parse(init?.body ?? '{}') as {
        model: string;
        stream?: boolean;
        messages: Array<{ role: string; content: string }>;
      };
      const system = body.messages.find(m => m.role === 'system')?.content ?? '';
      const role = Object.keys(ROLE_MARKERS).find(r => system.includes(ROLE_MARKERS[r])) ?? 'single';
      upstream.push({ role, stream: body.stream === true, signal: init?.signal });

      if (hangRole === role) {
        // A model that never answers: it stops only when the request is aborted.
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        });
      }
      if (failingRoles.has(role)) {
        return { ok: false, status: 503, text: async () => 'model down', json: async () => ({}) } as unknown as Response;
      }
      if (body.stream === true) return sseBody([`${role} `, 'text ', `from ${body.model}`]);
      const text = `${role} text from ${body.model}`;
      return {
        ok: true,
        status: 200,
        text: async () => text,
        json: async () => ({ choices: [{ message: { content: text } }], usage: { total_tokens: 7 } }),
      } as unknown as Response;
    })
  );
}

function chainDecision() {
  counter += 1;
  return {
    id: `dec_stream_${counter}`,
    strategyName: 'workflow',
    timestamp: new Date(),
    selectedModel: 'model-a',
    temperature: 0.3,
    maxTokens: 2000,
    streaming: false,
    enableTools: false,
    maxToolLoops: 0,
    reasoning: 'test',
    confidence: 0.9,
    complexityScore: 50,
    modelChain: {
      enabled: true,
      mergeStrategy: 'last',
      steps: [
        { model: 'model-a', role: 'draft' },
        { model: 'model-b', role: 'refine' },
        { model: 'model-c', role: 'review' },
      ],
    },
    metadata: {},
  };
}

async function readEvents(response: Response): Promise<StreamEvent[]> {
  const text = await response.text();
  return text
    .split('\n\n')
    .map(chunk => chunk.trim())
    .filter(chunk => chunk.startsWith('data: '))
    .map(chunk => JSON.parse(chunk.slice(6)) as StreamEvent);
}

async function startStream(body: Record<string, unknown>, signal?: AbortSignal) {
  const { NextRequest: Req } = await import('next/server');
  return POST(
    new Req('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useMemory: false, stream: true, ...body }),
      signal,
    })
  );
}

function savedAnswers(conversationId: unknown) {
  return memoryModule
    .getStorage()
    .getDatabase()
    .prepare(`SELECT content, model_used FROM messages WHERE conversation_id = ? AND role = 'assistant'`)
    .all(conversationId) as Array<{ content: string; model_used: string | null }>;
}

beforeAll(async () => {
  // The single-model fallback uses the OpenAI client, which is not replaced here. Point it at a port
  // nothing listens on, so this test never reaches a real model server running on the machine.
  process.env.LLM_BASE_URL = 'http://127.0.0.1:9/v1';
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  await memoryModule.initializeStorage();

  StrategyAnalyticsClass = (await import('@/app/lib/strategy/analytics/tracker')).StrategyAnalytics;
  const { strategyManager } = await import('@/app/lib/strategy/manager');
  strategySpy = vi.spyOn(strategyManager, 'executeStrategy');
  POST = (await import('@/app/api/llm/route')).POST;
});

afterAll(() => {
  delete process.env.LLM_BASE_URL;
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  failingRoles = new Set();
  hangRole = null;
  stubModelServers();
  strategySpy.mockReset().mockImplementation(async () => {
    const next = chainDecision();
    await new StrategyAnalyticsClass().logDecision(next as never);
    return next as never;
  });
});

describe('REVIEW_01 streaming (F20, R1-29)', () => {
  it('F20a: progress and text arrive while the workflow runs, and the final answer equals the saved one', async () => {
    const response = await startStream({ messages: [{ role: 'user', content: 'Stream this answer' }] });
    expect(response.headers.get('Content-Type')).toBe('text/event-stream');
    const events = await readEvents(response);

    // Order: metadata first, one started and one done per step, text, then final last.
    expect(events[0].type).toBe('metadata');
    expect(events[events.length - 1].type).toBe('final');
    const progress = events.filter(e => e.type === 'progress');
    expect(progress.map(e => `${e.phase}:${e.status}`)).toEqual([
      'draft:started', 'draft:done', 'refine:started', 'refine:done', 'review:started', 'review:done',
    ]);
    expect(progress[0]).toMatchObject({ step: 1, steps: 3, model: 'model-a' });

    // Only the last step streams its text; earlier steps are not streamed.
    expect(upstream.map(u => `${u.role}:${u.stream}`)).toEqual(['draft:false', 'refine:false', 'review:true']);
    const deltas = events.filter(e => e.type === 'text').map(e => String(e.delta));
    expect(deltas.length).toBeGreaterThan(1);
    const streamed = deltas.join('').trim();

    const final = events[events.length - 1];
    expect(final.content).toBe(streamed);
    expect(final.content).toBe('review text from model-c');
    expect(final.model).toBe('model-c');

    // The saved answer is the same text.
    const saved = savedAnswers(final.conversationId);
    expect(saved).toHaveLength(1);
    expect(saved[0].content).toBe(final.content);
    expect(saved[0].model_used).toBe('model-c');
    expect(final.decisionId).toBeTruthy();
  });

  it('F20b: when the last step fails, the final answer is the earlier draft and replaces anything streamed', async () => {
    failingRoles = new Set(['review']);
    const events = await readEvents(await startStream({ messages: [{ role: 'user', content: 'Review will fail' }] }));
    const final = events[events.length - 1];

    expect(final.type).toBe('final');
    expect(String(final.content)).toContain('refine text from model-b');
    expect(String(final.content)).toMatch(/some checks did not run \(review\)/);
    expect(events.filter(e => e.type === 'progress').some(e => e.phase === 'review' && e.status === 'failed')).toBe(true);
    expect(savedAnswers(final.conversationId)[0].content).toBe(final.content);
  });

  it('F20c: Cancel stops the model request, ends the stream and saves no answer', async () => {
    hangRole = 'refine';
    const controller = new AbortController();
    const response = await startStream({ messages: [{ role: 'user', content: 'Cancel me' }] }, controller.signal);

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    // Read until the refine step has started: the hanging model request is then open.
    while (!received.includes('"phase":"refine","model":"model-b","status":"started"')) {
      const { done, value } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
    }
    // The progress event is sent just before the request; wait until the request is open.
    await vi.waitFor(() => expect(upstream.some(u => u.role === 'refine')).toBe(true));
    const hanging = upstream.find(u => u.role === 'refine');
    expect(hanging).toBeTruthy();
    expect(hanging!.signal!.aborted).toBe(false);

    controller.abort(); // the Cancel button closes the connection

    // The stream ends with a cancelled event.
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
    }
    expect(hanging!.signal!.aborted).toBe(true);
    expect(rest).toContain('"type":"cancelled"');
    expect(rest).not.toContain('"type":"final"');
    // No later step was started, and nothing was saved as an answer.
    expect(upstream.map(u => u.role)).toEqual(['draft', 'refine']);
    const conversationId = JSON.parse(received.split('\n\n')[0].slice(6)).conversationId;
    expect(savedAnswers(conversationId)).toHaveLength(0);
  });

  it('F20d: Cancel during the streamed last step aborts that model request too', async () => {
    // The last step streams; a model that sends a few words and then waits.
    const controller = new AbortController();
    let streamSignal: AbortSignal | undefined;
    const original = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string; signal?: AbortSignal }) => {
      const body = JSON.parse(init?.body ?? '{}') as { stream?: boolean };
      if (url.endsWith('/chat/completions') && body.stream === true) {
        streamSignal = init?.signal;
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'partial ' } }] })}\n\n`));
              init?.signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
            },
          }),
          { status: 200 }
        );
      }
      return (original as unknown as (u: string, i?: unknown) => Promise<Response>)(url, init);
    }));

    const response = await startStream({ messages: [{ role: 'user', content: 'Cancel while streaming' }] }, controller.signal);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    while (!received.includes('"type":"text"')) {
      const { done, value } = await reader.read();
      if (done) break;
      received += decoder.decode(value, { stream: true });
    }
    expect(streamSignal?.aborted).toBe(false);
    controller.abort();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
    }
    expect(streamSignal?.aborted).toBe(true);
    expect(rest).toContain('"type":"cancelled"');
  });

  it('F20e: without stream: true the reply is one JSON answer, as before', async () => {
    const { NextRequest: Req } = await import('next/server');
    const response = await POST(
      new Req('http://localhost/api/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useMemory: false, stream: false, messages: [{ role: 'user', content: 'One reply' }] }),
      })
    );
    expect(response.headers.get('Content-Type')).toContain('application/json');
    const json = (await response.json()) as { content: string };
    expect(json.content).toBe('review text from model-c');
    // Nothing is streamed from the model in this mode.
    expect(upstream.every(u => u.stream === false)).toBe(true);
  });

  it('F20f: a workflow that fails is retried as a single-model answer inside the stream', async () => {
    failingRoles = new Set(['draft', 'refine', 'review']);
    const events = await readEvents(await startStream({ messages: [{ role: 'user', content: 'All steps fail' }] }));
    const last = events[events.length - 1];
    // The single-model call is not a chain step, so the stub also fails it: the stream ends in a clear error.
    expect(events.some(e => e.type === 'progress' && e.phase === 'single-model fallback')).toBe(true);
    expect(last.type).toBe('error');
    expect(String(last.error)).toBeTruthy();
  });
});
