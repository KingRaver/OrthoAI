// @vitest-environment node
//
// REVIEW_01 Phase 0 (R1-01): wrong or lost answers, tests F1, F12, F13, F14.
// Real route, real orchestrator, real chain, real storage. Only the HTTP calls to
// the model servers are replaced.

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

let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let memoryModule: typeof import('@/app/lib/memory');
let ChainWorkflow: typeof import('@/app/lib/strategy/workflows/chain').ModelChainWorkflow;
let StrategyAnalyticsClass: typeof import('@/app/lib/strategy/analytics/tracker').StrategyAnalytics;
let strategySpy: ReturnType<typeof vi.spyOn>;
let modelCalls: Array<{ model: string; role: string }>;
let failingRoles: Set<string>;
let counter = 0;

const ROLE_MARKERS: Record<string, string> = {
  draft: 'DRAFT MODE',
  refine: 'REFINE MODE',
  review: 'EXPERT REVIEW MODE',
};

function stubModelServers() {
  modelCalls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { model: string; messages: Array<{ role: string; content: string }> };
      const system = body.messages.find(m => m.role === 'system')?.content ?? '';
      const role = Object.keys(ROLE_MARKERS).find(r => system.includes(ROLE_MARKERS[r])) ?? 'unknown';
      modelCalls.push({ model: body.model, role });
      if (failingRoles.has(role)) {
        return { ok: false, status: 503, text: async () => 'model down', json: async () => ({}) } as unknown as Response;
      }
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

function chainDecision(mergeStrategy: 'last' | 'concat' | 'vote' = 'last') {
  counter += 1;
  return {
    id: `dec_answers_${counter}`,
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
      mergeStrategy,
      steps: [
        { model: 'model-a', role: 'draft' },
        { model: 'model-b', role: 'refine' },
        { model: 'model-c', role: 'review' },
      ],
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

  ChainWorkflow = (await import('@/app/lib/strategy/workflows/chain')).ModelChainWorkflow;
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
  failingRoles = new Set();
  stubModelServers();
  strategySpy.mockReset().mockImplementation(async () => {
    const next = chainDecision();
    await new StrategyAnalyticsClass().logDecision(next as never);
    return next as never;
  });
});

const steps = [
  { model: 'model-a', role: 'draft' as const },
  { model: 'model-b', role: 'refine' as const },
  { model: 'model-c', role: 'review' as const },
];

describe('REVIEW_01 wrong or lost answers (F1, F12, F13, F14)', () => {
  it('F1: a failed step never becomes the answer, in every position and every merge mode', async () => {
    for (const mergeStrategy of ['last', 'concat', 'vote'] as const) {
      for (const failing of ['draft', 'refine', 'review'] as const) {
        failingRoles = new Set([failing]);
        const result = await ChainWorkflow.executeChain({ enabled: true, steps, mergeStrategy }, [
          { role: 'user', content: 'question' },
        ]);
        expect(result.finalResponse).not.toMatch(/ERROR in/);
        expect(result.finalResponse).not.toMatch(/model down/);
        expect(result.failedSteps.map(f => f.role)).toEqual([failing]);
        expect(result.chainResults.map(r => r.role)).not.toContain(failing);
        // The last good draft is what is returned.
        const lastGood = steps.filter(s => s.role !== failing).pop()!;
        expect(result.finalResponse).toContain(`${lastGood.role} text from ${lastGood.model}`);
        expect(result.answeringModel).toBe(lastGood.model);
      }
    }

    // Every step failing fails the request instead of returning error text.
    failingRoles = new Set(['draft', 'refine', 'review']);
    await expect(
      ChainWorkflow.executeChain({ enabled: true, steps, mergeStrategy: 'last' }, [
        { role: 'user', content: 'question' },
      ])
    ).rejects.toThrow(/Every chain step failed/);
  });

  it('F12: the saved answer names the model whose text was used, including after a failed last step', async () => {
    failingRoles = new Set(['review']); // model-c fails, so model-b's refined draft is the answer
    const result = await post({ messages: [{ role: 'user', content: 'Which model answered?' }] });
    expect(result.status).toBe(200);
    expect(result.json.model).toBe('model-b');
    expect(String(result.json.content)).toMatch(/some checks did not run \(review\)/);

    const saved = memoryModule
      .getStorage()
      .getDatabase()
      .prepare(`SELECT model_used, content FROM messages WHERE conversation_id = ? AND role = 'assistant'`)
      .all(result.json.conversationId) as Array<{ model_used: string | null; content: string }>;
    expect(saved).toHaveLength(1);
    expect(saved[0].model_used).toBe('model-b');
    expect(saved[0].content).not.toMatch(/ERROR in/);

    // No failed step: the last step's model is saved.
    failingRoles = new Set();
    const clean = await post({ messages: [{ role: 'user', content: 'Again' }] });
    const cleanSaved = memoryModule
      .getStorage()
      .getDatabase()
      .prepare(`SELECT model_used FROM messages WHERE conversation_id = ? AND role = 'assistant'`)
      .get(clean.json.conversationId) as { model_used: string };
    expect(cleanSaved.model_used).toBe('model-c');
  });

  it('F13: when saving the finished answer fails, the answer is still returned, with a warning and no second model call', async () => {
    const original = memoryModule.MemoryManager.prototype.saveMessage;
    vi.spyOn(memoryModule.MemoryManager.prototype, 'saveMessage').mockImplementation(async function (
      this: InstanceType<typeof memoryModule.MemoryManager>,
      conversationId,
      role,
      content,
      metadata
    ) {
      if (role === 'assistant') throw new Error('disk full');
      return original.call(this, conversationId, role, content, metadata);
    });

    const result = await post({ messages: [{ role: 'user', content: 'Will the answer survive?' }] });
    expect(result.status).toBe(200);
    expect(String(result.json.content)).toContain('review text from model-c');
    expect(String(result.json.saveWarning)).toMatch(/could not be saved/);
    expect(typeof result.json.conversationId).toBe('string');
    // One pass through the three chain steps, and nothing more.
    expect(modelCalls).toHaveLength(3);
    vi.mocked(memoryModule.MemoryManager.prototype.saveMessage).mockRestore();
  });

  it('F14: from the sixth question on, the history sent starts with a user message and alternates', async () => {
    const { trimHistoryToUserStart } = await import('@/app/lib/llm/history');
    const { MultiModelOrchestrator } = await import('@/app/lib/strategy/orchestrator');
    const sent: Array<Array<{ role: string }>> = [];
    vi.spyOn(MultiModelOrchestrator, 'executeWorkflow').mockImplementation(async (_d, messages) => {
      sent.push(messages as Array<{ role: string }>);
      return {
        response: 'ok',
        answeringModel: 'model-a',
        workflowMetadata: { type: 'chain', steps: 1, totalTime: 1, failedSteps: [] },
        tokensUsed: 1,
      } as never;
    });

    for (const questions of [1, 5, 6, 7, 11, 20]) {
      const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (let q = 1; q <= questions; q += 1) {
        history.push({ role: 'user', content: `Question ${q}` });
        if (q < questions) history.push({ role: 'assistant', content: `Answer ${q}` });
      }

      const trimmed = trimHistoryToUserStart(history, 10);
      expect(trimmed[0].role).toBe('user');
      for (let i = 1; i < trimmed.length; i += 1) expect(trimmed[i].role).not.toBe(trimmed[i - 1].role);
      expect(trimmed.length).toBeLessThanOrEqual(10);
      expect(trimmed[trimmed.length - 1].content).toBe(`Question ${questions}`);

      // And through the route: the first message after the system message is a user message.
      const result = await post({ messages: history });
      expect(result.status).toBe(200);
      const afterSystem = sent[sent.length - 1].slice(1);
      expect(afterSystem[0].role).toBe('user');
      expect(afterSystem.map(m => m.role).every((role, i) => role === (i % 2 === 0 ? 'user' : 'assistant'))).toBe(true);
    }
    vi.mocked(MultiModelOrchestrator.executeWorkflow).mockRestore();
  });
});
