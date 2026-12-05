// @vitest-environment node
//
// REVIEW_01 Phase 4: models and context size.
//   F18 (R1-27): each model's real context size; prompt plus reply fit; an oversized prompt is cut and reported.
//   F19 (R1-56): no code path selects or calls Meditron; the second model is an optional setting.
// Real route, real chain, real storage. Only the HTTP calls to the model servers are replaced.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import fs from 'fs';
import path from 'path';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import {
  ContextTooSmallError,
  MIN_REPLY_TOKENS,
  estimateMessagesTokens,
  findModelContextSpec,
  fitReply,
  fitRequestToModel,
  getAllowedContextTokens,
  getModelContext,
  getSmallestContext,
  resetContextSizeCacheForTests,
} from '@/app/lib/llm/contextSize';
import { fitPromptToContext, type PromptBlock } from '@/app/lib/llm/promptFit';

// A long knowledge passage: about 3,000 tokens by the app's own estimate.
const BIG_KNOWLEDGE = 'Achilles tendon repair outcomes and rehabilitation protocol detail. '.repeat(140);

vi.mock('@/app/lib/knowledge', () => ({
  getKnowledgeManager: () => ({
    search: async () => [
      {
        document: { title: 'Large guideline', subspecialty: 'sports' },
        chunk: { content: BIG_KNOWLEDGE },
        similarity: 0.9,
      },
    ],
  }),
}));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({
    searchEvidence: async () => [],
    searchReferenceItems: () => [],
  }),
}));

type Sent = { url: string; body: { model: string; max_tokens?: number; messages: Array<{ role: string; content: string }> } };

let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let memoryModule: typeof import('@/app/lib/memory');
let StrategyAnalyticsClass: typeof import('@/app/lib/strategy/analytics/tracker').StrategyAnalytics;
let strategySpy: ReturnType<typeof vi.spyOn>;
let sent: Sent[];
let serverContext: Record<string, number | null>; // server root -> n_ctx, null = unreachable
let counter = 0;

function stubServers() {
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/props')) {
        const root = url.replace(/\/props$/, '');
        const nCtx = root in serverContext ? serverContext[root] : 32768;
        if (nCtx === null) throw new TypeError('fetch failed');
        return { ok: true, status: 200, json: async () => ({ default_generation_settings: { n_ctx: nCtx } }) } as unknown as Response;
      }
      // Only chat calls to a model are recorded (the app also calls an embedding server).
      if (url.endsWith('/chat/completions')) sent.push({ url, body: JSON.parse(init?.body ?? '{}') });
      return {
        ok: true,
        status: 200,
        text: async () => 'answer',
        json: async () => ({ choices: [{ message: { content: 'answer text' } }], usage: { total_tokens: 7 } }),
      } as unknown as Response;
    })
  );
}

function decision(maxTokens: number) {
  counter += 1;
  return {
    id: `dec_models_${counter}`,
    strategyName: 'workflow',
    timestamp: new Date(),
    selectedModel: 'biomistral-7b-instruct',
    temperature: 0.3,
    maxTokens,
    streaming: false,
    enableTools: false,
    maxToolLoops: 0,
    reasoning: 'test',
    confidence: 0.9,
    complexityScore: 50,
    modelChain: {
      enabled: true,
      mergeStrategy: 'last',
      steps: [{ model: 'biomistral-7b-instruct', role: 'draft' }],
    },
    metadata: {},
  };
}

async function post(body: Record<string, unknown>) {
  const { NextRequest: Req } = await import('next/server');
  const response = await POST(
    new Req('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useMemory: false, stream: false, ...body }),
    })
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

beforeAll(async () => {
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
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

beforeEach(() => {
  serverContext = {};
  resetContextSizeCacheForTests();
  stubServers();
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_SECOND_MODEL;
});

afterEach(() => {
  delete process.env.LLM_SECOND_MODEL;
});

const ROOT = 'http://localhost:8080';

describe('REVIEW_01 context size (F18, R1-27)', () => {
  it('F18a: each model has its own allowed size, and the server size only lowers it', async () => {
    // BioMistral: the model card says 2,048, even though the server was started with 32,768.
    serverContext[ROOT] = 32768;
    expect((await getModelContext('biomistral-7b-instruct')).tokens).toBe(2048);

    // Gemma 4 E4B: trained 131,072, tested to 16,384, so the app allows 16,384 (aliases still match).
    expect(getAllowedContextTokens('gemma-4-e4b')).toBe(16384);
    expect(getAllowedContextTokens('Gemma-4-E4B-it-Q4_K_M')).toBe(16384);
    expect(getAllowedContextTokens('gemma-4-12b')).toBe(16384);
    expect(getAllowedContextTokens('qwen3.5-9b')).toBe(16384);
    expect(findModelContextSpec('gemma-4-e4b')?.label).toBe('Gemma 4 E4B');

    // A server started with less than the allowed size wins.
    serverContext[ROOT] = 8192;
    resetContextSizeCacheForTests();
    const smaller = await getModelContext('gemma-4-e4b');
    expect(smaller.tokens).toBe(8192);
    expect(smaller.source).toBe('server and trained length');

    // Meditron is no longer known to the app: only the server size is used.
    expect(findModelContextSpec('meditron-7b')).toBeNull();
    resetContextSizeCacheForTests();
    expect((await getModelContext('meditron-7b')).source).toBe('server');
  });

  it('F18b: a server that cannot be reached falls back to the app figure, or to unknown', async () => {
    serverContext[ROOT] = null;
    const known = await getModelContext('biomistral-7b-instruct');
    expect(known).toMatchObject({ tokens: 2048, source: 'trained length' });
    resetContextSizeCacheForTests();
    const unknown = await getModelContext('some-new-model');
    expect(unknown).toMatchObject({ tokens: null, source: 'unknown' });
  });

  it('F18c: the smallest size among the models a workflow calls is the one used', async () => {
    serverContext[ROOT] = 32768;
    const smallest = await getSmallestContext(['gemma-4-e4b', 'biomistral-7b-instruct']);
    expect(smallest?.model).toBe('biomistral-7b-instruct');
    expect(smallest?.tokens).toBe(2048);
  });

  it('F18d: the reply limit is lowered to fit, and a prompt that leaves no room is refused', async () => {
    const context = { model: 'm', tokens: 2048, serverTokens: 2048, trainedTokens: 2048, source: 'server and trained length' as const };
    const fits = fitReply('m', context, 1000, 6000);
    expect(fits.reduced).toBe(true);
    expect(fits.maxTokens + fits.promptTokens).toBeLessThanOrEqual(2048);

    const roomy = fitReply('m', context, 500, 600);
    expect(roomy).toMatchObject({ maxTokens: 600, reduced: false });

    expect(() => fitReply('m', context, 2048 - MIN_REPLY_TOKENS, 6000)).toThrow(ContextTooSmallError);
    expect(() => fitReply('m', context, 5000, 6000)).toThrow(/too long for m/);

    // Unknown size: nothing is changed and the result says the size is unknown.
    const unknown = fitReply('m', { ...context, tokens: null, source: 'unknown' }, 9000, 6000);
    expect(unknown).toMatchObject({ maxTokens: 6000, contextTokens: null });
  });

  it('F18e: every request logs that the prompt and the reply fit', async () => {
    serverContext[ROOT] = 32768;
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const messages = [{ role: 'user' as const, content: 'x'.repeat(1500) }];
    const fit = await fitRequestToModel('biomistral-7b-instruct', messages, 6000);
    const logged = info.mock.calls.map(call => JSON.parse(String(call[0]))).find(l => l.component === 'llm-context');
    info.mockRestore();
    expect(logged).toBeTruthy();
    expect(logged.contextTokens).toBe(2048);
    expect(logged.total).toBeLessThanOrEqual(2048);
    expect(logged.maxTokens).toBe(fit.maxTokens);
    expect(logged.promptTokens).toBe(estimateMessagesTokens(messages));
  });

  it('F18f: an oversized prompt is cut by whole blocks, least important first, and reported', async () => {
    const block = (label: string, priority: number, chars: number, required = false): PromptBlock => ({
      label,
      priority,
      required,
      text: `\n\n## ${label}\n${'a'.repeat(chars)}`,
    });
    const history = [
      { role: 'user' as const, content: 'first question ' + 'q'.repeat(300) },
      { role: 'assistant' as const, content: 'first answer ' + 'r'.repeat(300) },
      { role: 'user' as const, content: 'newest question' },
    ];
    const result = await fitPromptToContext({
      model: 'biomistral-7b-instruct',
      contextTokens: 2048,
      basePrompt: 'b'.repeat(1500),
      blocks: [
        block('patient case', 100, 600, true),
        block('memory', 40, 900),
        block('knowledge', 30, 4500),
        block('evidence', 20, 900),
        block('references', 10, 900),
      ],
      history,
      requestedMaxTokens: 6000,
    });

    // Least important blocks go first; the patient case is never dropped.
    expect(result.droppedBlocks[0]).toBe('references');
    expect(result.droppedBlocks).toContain('knowledge');
    expect(result.droppedBlocks).not.toContain('patient case');
    // R02-M3: the kept blocks come back as context text; the system prompt holds the instructions only.
    expect(result.systemPrompt).toBe('b'.repeat(1500));
    expect(result.contextText).toContain('## patient case');
    expect(result.contextText).not.toContain('## knowledge');
    // What is kept is whole: no block is cut part way.
    expect(result.contextText).toContain('a'.repeat(600));
    // The newest message is never cut, and the report says what was left out.
    expect(result.history[result.history.length - 1].content).toBe('newest question');
    expect(result.note).toMatch(/Left out to fit the model's size limit \(2048 tokens\).*knowledge/);
    // Prompt plus the smallest reply fits.
    expect(result.promptTokens + MIN_REPLY_TOKENS).toBeLessThanOrEqual(2048);
  });

  it('F18g: older turns go before the newest message, and a message that cannot fit is refused, not cut', async () => {
    const history = [
      { role: 'user' as const, content: 'old '.repeat(400) },
      { role: 'assistant' as const, content: 'older answer '.repeat(100) },
      { role: 'user' as const, content: 'newest question' },
    ];
    const trimmed = await fitPromptToContext({
      model: 'm', contextTokens: 2048, basePrompt: 'b'.repeat(3000), blocks: [], history, requestedMaxTokens: 6000,
    });
    expect(trimmed.droppedTurns).toBeGreaterThan(0);
    expect(trimmed.history[0].role).toBe('user');
    expect(trimmed.history[trimmed.history.length - 1].content).toBe('newest question');

    await expect(
      fitPromptToContext({
        model: 'm',
        contextTokens: 2048,
        basePrompt: 'b'.repeat(500),
        blocks: [],
        history: [{ role: 'user', content: 'z'.repeat(9000) }],
        requestedMaxTokens: 6000,
      })
    ).rejects.toThrow(ContextTooSmallError);
  });

  it('F18h: through the real route, a 32,768 server still gets a prompt and reply inside BioMistral\'s 2,048', async () => {
    serverContext[ROOT] = 32768;
    strategySpy.mockReset().mockImplementation(async () => {
      const next = decision(6000);
      await new StrategyAnalyticsClass().logDecision(next as never);
      return next as never;
    });

    const result = await post({
      model: 'biomistral-7b-instruct',
      messages: [{ role: 'user', content: 'What are the options after an Achilles tendon rupture?' }],
    });
    expect(result.status).toBe(200);

    expect(sent).toHaveLength(1);
    const body = sent[0].body;
    const promptTokens = estimateMessagesTokens(body.messages as never);
    expect(body.max_tokens).toBeGreaterThanOrEqual(MIN_REPLY_TOKENS);
    expect(promptTokens + (body.max_tokens ?? 0)).toBeLessThanOrEqual(2048);
    // The large knowledge passage did not fit, so it was left out and the reply says so.
    expect(JSON.stringify(body.messages)).not.toContain('Large guideline');
    expect(String(result.json.contextNote)).toMatch(/knowledge/);
  });

  it('F18i: with a larger allowed size the same passage is kept and nothing is reported', async () => {
    // Run the route as if the model were Gemma 4 E4B (allowed 16,384).
    serverContext[ROOT] = 16384;
    strategySpy.mockReset().mockImplementation(async () => {
      const next = { ...decision(6000), selectedModel: 'gemma-4-e4b' };
      next.modelChain = { enabled: true, mergeStrategy: 'last', steps: [{ model: 'gemma-4-e4b', role: 'draft' }] };
      await new StrategyAnalyticsClass().logDecision(next as never);
      return next as never;
    });

    const result = await post({
      model: 'gemma-4-e4b',
      messages: [{ role: 'user', content: 'What are the options after an Achilles tendon rupture?' }],
    });
    expect(result.status).toBe(200);
    expect(JSON.stringify(sent[0].body.messages)).toContain('Large guideline');
    expect(result.json.contextNote ?? null).toBeNull();
    expect(sent[0].body.max_tokens).toBe(6000);
  });

  it('F18k: the prompt is counted by the model server\'s own tokenizer, and the estimate is only a fallback (R1-28)', async () => {
    // R1-28 measured about 4 characters per token on the app's prompts; the estimate uses 3.
    const text = 'x'.repeat(4800); // estimate: 1,600 tokens; the server says 1,200
    const messages = [{ role: 'user' as const, content: text }];
    serverContext[ROOT] = 32768;

    // Server tokenizer available: its count is used, so a reply limit above the estimate's fits.
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.endsWith('/tokenize')) {
        const content = (JSON.parse(init?.body ?? '{}') as { content: string }).content;
        return { ok: true, status: 200, json: async () => ({ tokens: new Array(Math.ceil(content.length / 4)).fill(1) }) } as unknown as Response;
      }
      return (realFetch as unknown as (u: string, i?: unknown) => Promise<Response>)(url, init);
    }));
    resetContextSizeCacheForTests();
    const exact = await fitRequestToModel('biomistral-7b-instruct', messages, 6000);
    expect(exact.promptTokens).toBe(1200 + 8);
    expect(exact.maxTokens).toBe(2048 - 1208 - 32);

    // Tokenizer unreachable: the cautious estimate is used instead.
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/tokenize')) throw new TypeError('fetch failed');
      return { ok: true, status: 200, json: async () => ({ default_generation_settings: { n_ctx: 32768 } }) } as unknown as Response;
    }));
    resetContextSizeCacheForTests();
    const estimated = await fitRequestToModel('biomistral-7b-instruct', messages, 6000);
    expect(estimated.promptTokens).toBe(1600 + 8);
    expect(estimated.maxTokens).toBeLessThan(exact.maxTokens);
    stubServers();
  });

  it('F18j: a message too long for the model is refused with a clear message, and no model call is made', async () => {
    serverContext[ROOT] = 32768;
    strategySpy.mockReset().mockImplementation(async () => {
      const next = decision(6000);
      await new StrategyAnalyticsClass().logDecision(next as never);
      return next as never;
    });

    const result = await post({
      model: 'biomistral-7b-instruct',
      messages: [{ role: 'user', content: 'long '.repeat(3000) }],
    });
    expect(result.status).toBe(413);
    expect(String(result.json.error)).toMatch(/too long for biomistral-7b-instruct/);
    expect(sent).toHaveLength(0);
  });
});

describe('REVIEW_01 Meditron removed (F19, R1-56)', () => {
  it('F19a: the workflow drafts with BioMistral alone unless a second model is set', async () => {
    const { WorkflowStrategy } = await import('@/app/lib/strategy/implementations/workflowStrategy');
    const context = {
      userMessage: 'Achilles tendon rupture surgical repair options',
      conversationHistory: [],
      detectedMode: 'clinical-consult',
      complexityScore: 70,
    } as never;

    const alone = await new WorkflowStrategy().decide(context);
    expect(alone.ensembleConfig?.models).toEqual(['biomistral-7b-instruct']);
    expect(JSON.stringify(alone)).not.toMatch(/meditron/i);

    process.env.LLM_SECOND_MODEL = 'my-second-model';
    const pair = await new WorkflowStrategy().decide(context);
    expect(pair.ensembleConfig?.models).toEqual(['biomistral-7b-instruct', 'my-second-model']);
    expect(Object.keys(pair.ensembleConfig?.weights ?? {})).toEqual(['biomistral-7b-instruct', 'my-second-model']);

    // Naming the main model as the second one does not add it twice.
    process.env.LLM_SECOND_MODEL = 'biomistral-7b-instruct';
    const same = await new WorkflowStrategy().decide(context);
    expect(same.ensembleConfig?.models).toEqual(['biomistral-7b-instruct']);
  });

  it('F19b: the model list, the fallbacks and the size-based helpers never name Meditron', async () => {
    const { getFallbackModels } = await import('@/app/lib/llm/resilience');
    expect(getFallbackModels('biomistral-7b-instruct')).toEqual(['biomistral-7b-instruct']);

    const { buildStrategyContext } = await import('@/app/lib/strategy/context');
    const built = await buildStrategyContext({ userMessage: 'knee pain', conversationHistory: [] });
    expect(built.availableModels.map(m => m.name)).toEqual(['biomistral-7b-instruct']);
    expect(built.availableModels[0].contextWindow).toBe(2048);

    process.env.LLM_SECOND_MODEL = 'my-second-model';
    const withSecond = await buildStrategyContext({ userMessage: 'knee pain', conversationHistory: [] });
    expect(withSecond.availableModels.map(m => m.name)).toEqual(['biomistral-7b-instruct', 'my-second-model']);

    const { ResourceConstraints } = await import('@/app/lib/strategy/resources/constraints');
    expect(ResourceConstraints.selectLowGPUModel()).toBe('biomistral-7b-instruct');
  });

  it('F19c: the app answers with no second server running', async () => {
    serverContext[ROOT] = 32768;
    strategySpy.mockReset().mockImplementation(async () => {
      const next = decision(1000);
      await new StrategyAnalyticsClass().logDecision(next as never);
      return next as never;
    });
    const result = await post({
      model: 'biomistral-7b-instruct',
      messages: [{ role: 'user', content: 'Hello' }],
    });
    expect(result.status).toBe(200);
    expect(sent.every(call => !/meditron/i.test(JSON.stringify(call)))).toBe(true);
  });

  it('F19d: no source file names Meditron as a model, except the stored column and old records', () => {
    const roots = ['app', 'components'];
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name) && /meditron/i.test(fs.readFileSync(full, 'utf8'))) {
          hits.push(path.relative(process.cwd(), full));
        }
      }
    };
    // This test runs in the temp folder; read the real repository through the link's target.
    const repo = path.dirname(fs.realpathSync(path.join(process.cwd(), 'app')));
    for (const root of roots) {
      const dir = path.join(repo, root);
      if (fs.existsSync(dir)) walk(dir);
    }
    // The weights column keeps its name so saved rows stay valid; it is the only allowed mention.
    expect(hits.map(h => h.replace(/^.*?(app|components)/, '$1')).sort()).toEqual([
      'app/lib/clinical/subspecialty.ts',
    ]);
  });
});
