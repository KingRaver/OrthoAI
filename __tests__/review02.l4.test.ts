// @vitest-environment node
//
// REVIEW_02 R02-L4: the streaming path does what the JSON path does. The real route, the real tool
// executor and real storage run. The model is a small HTTP server inside this test that records the
// headers and body of every request.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NextRequest } from 'next/server';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

vi.mock('@/app/lib/knowledge', () => ({ getKnowledgeManager: () => ({ search: async () => [] }) }));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({ searchEvidence: async () => [], searchReferenceItems: () => [] }),
}));

type ModelRequest = {
  authorization: string | undefined;
  body: {
    stream?: boolean;
    temperature?: number;
    top_p?: number;
    tools?: Array<{ function: { name: string } }>;
    messages: Array<{ role: string; content?: string | null; tool_calls?: unknown[] }>;
  };
};
/** One model reply: the pieces of a stream, or a whole JSON reply. */
type Reply = { deltas: Array<Record<string, unknown>> } | { message: Record<string, unknown> };

let server: http.Server;
let requests: ModelRequest[];
let replies: Reply[];
let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let memoryModule: typeof import('@/app/lib/memory');
let toolsAllowed = true;
let counter = 0;

function startFakeModel(): Promise<number> {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      if (req.url?.endsWith('/props')) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ default_generation_settings: { n_ctx: 32768 } }));
        return;
      }
      if (!req.url?.endsWith('/chat/completions')) {
        res.statusCode = 404;
        res.end('{}');
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests.push({ authorization: req.headers.authorization, body });
      const reply = replies.shift() ?? { deltas: [{ content: 'done' }] };
      if ('message' in reply) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ choices: [{ index: 0, message: reply.message }], usage: { total_tokens: 5 } }));
        return;
      }
      res.setHeader('Content-Type', 'text/event-stream');
      for (const delta of reply.deltas) res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

/** Sends one question and returns the reply: its content type, the text shown and the conversation. */
async function ask(body: Record<string, unknown> = {}) {
  const { NextRequest: Req } = await import('next/server');
  const response = await POST(
    new Req('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemma-4-e4b',
        useMemory: false,
        stream: true,
        enableTools: true,
        messages: [{ role: 'user', content: 'What is 6 times 7?' }],
        ...body,
      }),
    })
  );
  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('text/event-stream')) {
    const json = (await response.json()) as { content: string; conversationId: string };
    return { type, text: json.content, conversationId: json.conversationId };
  }
  const events = (await response.text())
    .split('\n')
    .filter(line => line.startsWith('data: '))
    .map(line => JSON.parse(line.slice(6)));
  return {
    type,
    text: events.map(event => event.choices?.[0]?.delta?.content ?? '').join(''),
    conversationId: events.find(event => event.type === 'metadata')?.conversationId as string,
  };
}

const savedAnswer = (conversationId: string) =>
  memoryModule.getStorage().getConversationMessages(conversationId).filter(m => m.role === 'assistant').map(m => m.content);

/** A calculator call, split across stream pieces the way llama-server sends it. */
const streamedCall: Reply = {
  deltas: [
    { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'calculator', arguments: '' } }] },
    { tool_calls: [{ index: 0, function: { arguments: '{"expres' } }] },
    { tool_calls: [{ index: 0, function: { arguments: 'sion":"6*7"}' } }] },
  ],
};

beforeAll(async () => {
  const port = await startFakeModel();
  process.env.LLM_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.LLM_API_KEY = 'test-key-l4';
  process.env.ENABLE_GENERIC_TOOLS = 'true';
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  await memoryModule.initializeStorage();

  const { strategyManager } = await import('@/app/lib/strategy/manager');
  vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async () => ({
    id: `dec_l4_${++counter}`,
    strategyName: 'workflow',
    timestamp: new Date(),
    selectedModel: 'gemma-4-e4b',
    temperature: 0.2,
    maxTokens: 1000,
    streaming: true,
    enableTools: toolsAllowed,
    maxToolLoops: 3,
    reasoning: 'test',
    confidence: 0.9,
    complexityScore: 50,
    metadata: {},
  }) as never);
  vi.spyOn(strategyManager, 'logOutcome').mockResolvedValue(undefined as never);
  POST = (await import('@/app/api/llm/route')).POST;
});

afterAll(async () => {
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_API_KEY;
  delete process.env.ENABLE_GENERIC_TOOLS;
  await new Promise(resolve => server.close(resolve));
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  requests = [];
  replies = [];
  toolsAllowed = true;
});

describe('REVIEW_02 R02-L4: streaming parity', () => {
  it('sends the Authorization header on a streamed model call', async () => {
    await ask({ enableTools: false });
    expect(requests).toHaveLength(1);
    expect(requests[0].body.stream).toBe(true);
    expect(requests[0].authorization).toBe('Bearer test-key-l4');
  });

  it('runs a streamed tool call and streams the answer that follows', async () => {
    replies = [streamedCall, { deltas: [{ content: 'The answer ' }, { content: 'is 42.' }] }];

    const result = await ask();

    expect(result.type).toContain('text/event-stream');
    expect(result.text).toBe('The answer is 42.');
    expect(requests).toHaveLength(2);
    const [call, toolResult] = requests[1].body.messages.slice(-2);
    expect(call.tool_calls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'calculator', arguments: '{"expression":"6*7"}' } },
    ]);
    expect(toolResult.role).toBe('tool');
    expect(JSON.parse(toolResult.content!)).toEqual({ expression: '6*7', result: 42 });
    expect(savedAnswer(result.conversationId)).toEqual(['The answer is 42.']);
  });

  it('keeps temperature, top_p and tools on the call after a tool, streamed or not', async () => {
    replies = [streamedCall, { deltas: [{ content: '42' }] }];
    await ask();
    const streamed = requests;

    requests = [];
    replies = [
      { message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'calculator', arguments: '{"expression":"6*7"}' } }] } },
      { message: { role: 'assistant', content: '42' } },
    ];
    expect((await ask({ stream: false })).text).toBe('42');

    for (const round of [streamed, requests]) {
      expect(round).toHaveLength(2);
      for (const request of round) {
        expect(request.body.temperature).toBe(0.2);
        expect(request.body.top_p).toBe(0.85);
        expect(request.body.tools?.map(tool => tool.function.name)).toEqual(['get_weather', 'calculator']);
        expect(request.authorization).toBe('Bearer test-key-l4');
      }
    }
  });

  it('runs a tool call written as text, without showing it', async () => {
    replies = [
      { deltas: [{ content: '```js' }, { content: 'on\n{"name":"calculator",' }, { content: '"arguments":{"expression":"6*7"}}\n```' }] },
      { deltas: [{ content: 'It is 42.' }] },
    ];

    const result = await ask();

    expect(result.text).toBe('It is 42.');
    expect(requests).toHaveLength(2);
    expect(requests[1].body.messages.at(-1)?.role).toBe('tool');
  });

  it('shows an answer that only looks like it might be a tool call', async () => {
    replies = [{ deltas: [{ content: '{"note":' }, { content: ' "just JSON"}' }] }];
    const result = await ask();
    expect(result.text).toBe('{"note": "just JSON"}');
    expect(requests).toHaveLength(1);
  });

  it('stops a model that keeps asking for tools', async () => {
    replies = Array.from({ length: 10 }, () => streamedCall);
    await expect(ask()).rejects.toThrow('Max tool loop iterations reached');
    expect(requests).toHaveLength(6); // the first call and five after a tool
  });

  it('offers no tools in a stream when the strategy does not allow them', async () => {
    toolsAllowed = false;
    await ask();
    expect(requests[0].body.tools).toBeUndefined();
  });
});

describe('REVIEW_02 R02-L7: case titles stay out of the server log', () => {
  it('answers a chat about a patient case without logging its title', async () => {
    const { getCaseManager } = await import('@/app/lib/cases');
    const patient = getCaseManager().createCase('test-user', { title: 'Zebediah Quillfeather ACL' });
    const logs = [console.log, console.warn, console.error].map(fn => vi.mocked(fn));
    logs.forEach(log => log.mockClear());

    await ask({ caseId: patient.id });

    expect(JSON.stringify(requests[0].body.messages)).toContain('Zebediah Quillfeather');
    expect(JSON.stringify(logs.flatMap(log => log.mock.calls))).not.toContain('Zebediah');
  });
});
