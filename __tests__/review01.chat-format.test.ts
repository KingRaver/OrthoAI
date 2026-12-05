// @vitest-environment node
//
// REVIEW_01 R1-17: the messages the app sends must pass BioMistral's chat template.
//
// Part 1 always runs: the history sent to a model starts with a user turn and strictly
// alternates, and no text is dropped when turns are joined.
//
// Part 2 is skipped unless a BioMistral server answers on R01_APPLY_TEMPLATE_URL. It captures
// the app's REAL messages (the route's messages for several chat histories, and every message
// list the model chain builds) and sends each to the server's /apply-template, which checks the
// chat template and generates no text. Start the server alone, as in docs/STARTUP.md:
//
//   llama-server -m <BioMistral gguf> --alias biomistral-7b-instruct --port 8080 -ngl -1 -c 2048
//   R01_APPLY_TEMPLATE_URL=http://127.0.0.1:8080 npx vitest run __tests__/review01.chat-format.test.ts

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { mergeConsecutiveRoles, prepareHistory } from '@/app/lib/llm/history';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

vi.mock('@/app/lib/knowledge', () => ({
  getKnowledgeManager: () => ({ search: async () => [] }),
}));
vi.mock('@/app/lib/knowledge/clinicalKnowledgeBase', () => ({
  getClinicalKnowledgeBase: () => ({ searchEvidence: async () => [], searchReferenceItems: () => [] }),
}));

type Turn = { role: 'user' | 'assistant'; content: string };

describe('R1-17: history turns alternate (always runs)', () => {
  it('joins consecutive same-role turns in order and never drops text', () => {
    const history: Turn[] = [
      { role: 'user', content: 'Q1 unanswered' },
      { role: 'user', content: 'Q2' },
      { role: 'assistant', content: 'A2' },
      { role: 'user', content: 'Q3' },
    ];
    const merged = mergeConsecutiveRoles(history);
    expect(merged.map(m => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(merged[0].content).toBe('Q1 unanswered\n\nQ2');
    expect(merged.map(m => m.content).join(' ')).toMatch(/Q1 unanswered[\s\S]*Q2[\s\S]*A2[\s\S]*Q3/);
  });

  it('for histories of 1 to 20 questions, with any unanswered ones, starts with a user turn and alternates', () => {
    for (let questions = 1; questions <= 20; questions += 1) {
      for (const unanswered of [new Set<number>(), new Set([1]), new Set([2, 3]), new Set([questions - 1])]) {
        const history: Turn[] = [];
        for (let q = 1; q <= questions; q += 1) {
          history.push({ role: 'user', content: `Question ${q}` });
          if (q < questions && !unanswered.has(q)) history.push({ role: 'assistant', content: `Answer ${q}` });
        }
        const prepared = prepareHistory(history, 10);
        expect(prepared[0].role).toBe('user');
        prepared.forEach((turn, i) => expect(turn.role).toBe(i % 2 === 0 ? 'user' : 'assistant'));
        expect(prepared[prepared.length - 1].content).toMatch(new RegExp(`Question ${questions}$`));
      }
    }
  });
});

const serverUrl = process.env.R01_APPLY_TEMPLATE_URL;
const realFetch = globalThis.fetch;
const serverIsUp = serverUrl
  ? await realFetch(`${serverUrl}/health`, { signal: AbortSignal.timeout(1500) })
      .then(response => response.ok)
      .catch(() => false)
  : false;
const describeLive = serverIsUp ? describe : describe.skip;

let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let captured: Array<{ name: string; messages: Array<{ role: string; content: string }> }> = [];
let counter = 0;

async function applyTemplate(messages: unknown[]) {
  const response = await realFetch(`${serverUrl}/apply-template`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
  });
  const body = (await response.json()) as { prompt?: string; error?: { message?: string } };
  return { status: response.status, prompt: body.prompt, error: body.error?.message };
}

const conversation = (questions: number, unanswered: number[] = []): Turn[] => {
  const turns: Turn[] = [];
  for (let q = 1; q <= questions; q += 1) {
    turns.push({ role: 'user', content: `Question ${q}: 54-year-old with a grade ${q} ankle sprain.` });
    if (q < questions && !unanswered.includes(q)) turns.push({ role: 'assistant', content: `Answer ${q}: rest, ice, protected weight bearing.` });
  }
  return turns;
};

describeLive('R1-17: the app\'s real messages against BioMistral\'s chat template (live server)', () => {
  beforeAll(async () => {
    env = enterTempApp();
    for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => undefined);
    const memory = await import('@/app/lib/memory');
    const { RAGManager } = await import('@/app/lib/memory/rag');
    vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
    await memory.initializeStorage();
    const { strategyManager } = await import('@/app/lib/strategy/manager');
    const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
    const { MultiModelOrchestrator } = await import('@/app/lib/strategy/orchestrator');
    vi.spyOn(strategyManager, 'executeStrategy').mockImplementation(async () => {
      counter += 1;
      const decision = {
        id: `dec_fmt_${counter}`, strategyName: 'workflow', timestamp: new Date(), selectedModel: 'biomistral-7b-instruct',
        temperature: 0.3, maxTokens: 1000, streaming: false, enableTools: false, maxToolLoops: 0, reasoning: 'test',
        confidence: 0.9, complexityScore: 50, metadata: {},
        modelChain: { enabled: true, mergeStrategy: 'last', steps: [
          { model: 'biomistral-7b-instruct', role: 'draft' },
          { model: 'biomistral-7b-instruct', role: 'refine' },
          { model: 'biomistral-7b-instruct', role: 'review' },
        ] },
      };
      await new StrategyAnalytics().logDecision(decision as never);
      return decision as never;
    });
    vi.spyOn(MultiModelOrchestrator, 'executeWorkflow').mockImplementation(async (_decision, messages) => {
      captured.push({ name: 'route messages', messages: messages as never });
      return { response: 'ok', answeringModel: 'biomistral-7b-instruct',
        workflowMetadata: { type: 'chain', steps: 1, totalTime: 1, failedSteps: [] }, tokensUsed: 1 } as never;
    });
    POST = (await import('@/app/api/llm/route')).POST;
  });

  afterAll(async () => {
    (await import('@/app/lib/memory')).resetMemoryManagerForTests();
    env.cleanup();
    vi.restoreAllMocks();
  });

  const sendThroughRoute = async (history: Turn[]) => {
    const { NextRequest: Req } = await import('next/server');
    captured = [];
    const response = await POST(new Req('http://localhost/api/llm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useMemory: false, stream: false, messages: history }),
    }));
    expect(response.status).toBe(200);
    return captured[0].messages;
  };

  it('control: the template does refuse two user turns in a row and a history that starts with an assistant turn', async () => {
    const twoUsers = await applyTemplate([{ role: 'system', content: 'S' }, { role: 'user', content: 'A' }, { role: 'user', content: 'B' }]);
    expect(twoUsers.status).toBe(400);
    const assistantFirst = await applyTemplate([{ role: 'system', content: 'S' }, { role: 'assistant', content: 'A' }, { role: 'user', content: 'B' }]);
    expect(assistantFirst.status).toBe(400);
  });

  const scenarios: Array<[string, Turn[]]> = [
    ['the first question', conversation(1)],
    ['the sixth question (history of 11)', conversation(6)],
    ['a question after one that got no answer (an error bubble)', conversation(4, [3])],
    ['two earlier questions with no answer', conversation(5, [2, 3])],
    ['the twentieth question', conversation(20)],
  ];

  for (const [label, history] of scenarios) {
    it(`the route's messages pass the template: ${label}`, async () => {
      const messages = await sendThroughRoute(history);
      expect(messages[0].role).toBe('system');
      const result = await applyTemplate(messages);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(200);
      expect(result.prompt).toContain(history[history.length - 1].content);
    });
  }

  it('every message list the model chain builds passes the template (draft, refine, review)', async () => {
    const { ModelChainWorkflow } = await import('@/app/lib/strategy/workflows/chain');
    const routeMessages = await sendThroughRoute(conversation(4, [3]));
    const bodies: Array<{ messages: unknown[] }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, status: 200, text: async () => 'x', json: async () => ({ choices: [{ message: { content: 'A made-up step output.' } }], usage: { total_tokens: 3 } }) } as unknown as Response;
    }));
    await ModelChainWorkflow.executeChain({ enabled: true, mergeStrategy: 'last', steps: [
      { model: 'biomistral-7b-instruct', role: 'draft' }, { model: 'biomistral-7b-instruct', role: 'refine' }, { model: 'biomistral-7b-instruct', role: 'review' },
    ] }, routeMessages as never);
    vi.unstubAllGlobals();
    expect(bodies).toHaveLength(3);
    for (const body of bodies) {
      const result = await applyTemplate(body.messages);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(200);
    }
  });
});
