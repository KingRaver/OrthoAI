// @vitest-environment node
//
// REVIEW_01 Phase 0 (R1-01): patient separation, tests E1 to E7.
// These run the real route, real storage and real migrations in a temporary
// folder. Only the models, the knowledge base and the vector database are replaced.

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
vi.mock('@/app/lib/llm/resilience', async importOriginal => {
  const original = await importOriginal<typeof import('@/app/lib/llm/resilience')>();
  return { ...original, runWithModelFallback: vi.fn() };
});

let env: Review01Env;
let POST: (req: NextRequest) => Promise<Response>;
let storageDb: () => import('better-sqlite3').Database;
let makeCase: (title: string) => { id: string };
let orchestrator: { executeWorkflow: ReturnType<typeof vi.spyOn> };
let strategyManagerRef: { executeStrategy: ReturnType<typeof vi.spyOn> };
let fallback: ReturnType<typeof vi.fn>;
let StrategyAnalyticsClass: typeof import('@/app/lib/strategy/analytics/tracker').StrategyAnalytics;

let decisionCounter = 0;
function decision() {
  decisionCounter += 1;
  return {
    id: `dec_test_${decisionCounter}`,
    strategyName: 'workflow',
    timestamp: new Date(),
    selectedModel: 'biomistral-7b-instruct',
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
      steps: [{ model: 'biomistral-7b-instruct', role: 'draft' }],
      mergeStrategy: 'last',
    },
    metadata: {},
  };
}

async function post(body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const { NextRequest: Req } = await import('next/server');
  const response = await POST(
    new Req('http://localhost/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useMemory: false, stream: false, ...body }),
    })
  );
  const json = (await response.json()) as Record<string, unknown>;
  if (process.env.R01_DEBUG && response.status >= 500) process.stdout.write(`REPLY ${response.status} ${JSON.stringify(json)}\n`);
  return { status: response.status, json };
}

const count = (sql: string, ...params: unknown[]) =>
  (storageDb().prepare(sql).get(...params) as { n: number }).n;

/** Everything a refused request must leave unchanged. */
const snapshot = () => ({
  conversations: count('SELECT COUNT(*) AS n FROM conversations'),
  messages: count('SELECT COUNT(*) AS n FROM messages'),
  links: count('SELECT COUNT(*) AS n FROM case_conversations'),
  modelCalls: orchestrator.executeWorkflow.mock.calls.length + fallback.mock.calls.length,
});

beforeAll(async () => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  if (!process.env.R01_DEBUG) vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  if (!process.env.R01_DEBUG) vi.spyOn(console, 'error').mockImplementation(() => undefined);

  const memory = await import('@/app/lib/memory');
  const { RAGManager } = await import('@/app/lib/memory/rag');
  vi.spyOn(RAGManager.prototype, 'processMessageForRAG').mockResolvedValue(undefined);
  await memory.initializeStorage();
  storageDb = () => memory.getStorage().getDatabase();

  const { getCaseManager } = await import('@/app/lib/cases');
  makeCase = title => getCaseManager().createCase('test-user', { title });

  StrategyAnalyticsClass = (await import('@/app/lib/strategy/analytics/tracker')).StrategyAnalytics;
  const { strategyManager } = await import('@/app/lib/strategy/manager');
  const { MultiModelOrchestrator } = await import('@/app/lib/strategy/orchestrator');
  strategyManagerRef = { executeStrategy: vi.spyOn(strategyManager, 'executeStrategy') };
  orchestrator = { executeWorkflow: vi.spyOn(MultiModelOrchestrator, 'executeWorkflow') };

  const resilience = await import('@/app/lib/llm/resilience');
  fallback = resilience.runWithModelFallback as unknown as ReturnType<typeof vi.fn>;

  POST = (await import('@/app/api/llm/route')).POST;
});

afterAll(async () => {
  const memory = await import('@/app/lib/memory');
  memory.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  strategyManagerRef.executeStrategy.mockReset().mockImplementation(async () => {
    // Log the decision for real, as the strategy manager does, so outcomes can follow it.
    const next = decision();
    await new StrategyAnalyticsClass().logDecision(next as never);
    return next as never;
  });
  orchestrator.executeWorkflow.mockReset().mockImplementation(async () => ({
    response: 'A made-up clinical answer.',
    answeringModel: 'biomistral-7b-instruct',
    workflowMetadata: { type: 'chain', steps: 1, totalTime: 1, failedSteps: [] },
    tokensUsed: 10,
  }) as never);
  fallback.mockReset().mockRejectedValue(new Error('model down'));
});

describe('REVIEW_01 patient separation (E1 to E7)', () => {
  it('E1: two questions through the workflow path share one conversation and the reply carries its ID', async () => {
    const before = count('SELECT COUNT(*) AS n FROM conversations');
    const first = await post({ messages: [{ role: 'user', content: 'First question' }] });
    expect(first.status).toBe(200);
    expect(typeof first.json.conversationId).toBe('string');

    const second = await post({
      conversationId: first.json.conversationId,
      messages: [
        { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'A made-up clinical answer.' },
        { role: 'user', content: 'Second question' },
      ],
    });
    expect(second.status).toBe(200);
    expect(second.json.conversationId).toBe(first.json.conversationId);
    expect(count('SELECT COUNT(*) AS n FROM conversations') - before).toBe(1);
  });

  it('E2: when the models fail, the error reply still carries the conversation ID so a retry reuses it', async () => {
    orchestrator.executeWorkflow.mockRejectedValue(new Error('workflow down'));
    const failed = await post({ messages: [{ role: 'user', content: 'Will fail' }] });
    expect(failed.status).toBe(500);
    expect(typeof failed.json.conversationId).toBe('string');

    const before = count('SELECT COUNT(*) AS n FROM conversations');
    orchestrator.executeWorkflow.mockReset().mockResolvedValue({
      response: 'Recovered.',
      answeringModel: 'biomistral-7b-instruct',
      workflowMetadata: { type: 'chain', steps: 1, totalTime: 1, failedSteps: [] },
      tokensUsed: 5,
    } as never);
    const retry = await post({
      conversationId: failed.json.conversationId,
      messages: [{ role: 'user', content: 'Will fail' }],
    });
    expect(retry.status).toBe(200);
    expect(retry.json.conversationId).toBe(failed.json.conversationId);
    expect(count('SELECT COUNT(*) AS n FROM conversations')).toBe(before);
  });

  it('E4: a conversation sent for patient A and then for patient B is refused for B (409), saving and calling nothing', async () => {
    const a = makeCase('E4 patient A');
    const b = makeCase('E4 patient B');
    const first = await post({ caseId: a.id, messages: [{ role: 'user', content: 'About A' }] });
    expect(first.status).toBe(200);
    const conversationId = first.json.conversationId as string;
    const noPatientChat = await post({ messages: [{ role: 'user', content: 'General question' }] });
    const noPatientId = noPatientChat.json.conversationId as string;

    // R1-04: A to B, A to none, none to A. Each is refused, saves nothing and calls no model.
    const mismatches = [
      { name: 'A to B', body: { caseId: b.id, conversationId } },
      { name: 'A to none', body: { conversationId } },
      { name: 'none to A', body: { caseId: a.id, conversationId: noPatientId } },
    ];
    for (const mismatch of mismatches) {
      const before = snapshot();
      const refused = await post({ ...mismatch.body, messages: [{ role: 'user', content: `Mismatch ${mismatch.name}` }] });
      expect(refused.status, mismatch.name).toBe(409);
      expect(snapshot(), mismatch.name).toEqual(before);
    }
    expect(
      count('SELECT COUNT(*) AS n FROM case_conversations WHERE conversation_id = ?', conversationId)
    ).toBe(1);
  });

  it('E6: a question for a patient that does not exist is refused (404) and creates no conversation', async () => {
    // R1-04: unknown patient and unknown conversation. Each saves nothing and calls no model.
    const before = snapshot();
    const refused = await post({
      caseId: 'case_does_not_exist',
      messages: [{ role: 'user', content: 'Question for nobody' }],
    });
    expect(refused.status).toBe(404);
    expect(snapshot()).toEqual(before);

    const unknownConversation = await post({
      conversationId: 'conv_does_not_exist',
      messages: [{ role: 'user', content: 'Question for nothing' }],
    });
    expect(unknownConversation.status).toBe(404);
    expect(snapshot()).toEqual(before);

    // A known patient with a conversation that does not exist is also refused.
    const patient = makeCase('E6 real patient');
    const mixed = await post({
      caseId: patient.id,
      conversationId: 'conv_does_not_exist',
      messages: [{ role: 'user', content: 'Question' }],
    });
    expect(mixed.status).toBe(404);
    expect(snapshot()).toEqual(before);
  });

  it('E7: when linking the conversation to the patient fails, an error is returned and nothing is saved', async () => {
    const patient = makeCase('E7 patient');
    const db = storageDb();
    db.exec(`
      CREATE TRIGGER e7_fail_link BEFORE INSERT ON case_conversations
      BEGIN SELECT RAISE(ABORT, 'forced link failure'); END;
    `);
    try {
      const conversationsBefore = count('SELECT COUNT(*) AS n FROM conversations');
      const messagesBefore = count('SELECT COUNT(*) AS n FROM messages');
      const modelCallsBefore = orchestrator.executeWorkflow.mock.calls.length;

      const result = await post({ caseId: patient.id, messages: [{ role: 'user', content: 'Will not be saved' }] });

      expect(result.status).toBeGreaterThanOrEqual(500);
      expect(count('SELECT COUNT(*) AS n FROM conversations')).toBe(conversationsBefore);
      expect(count('SELECT COUNT(*) AS n FROM messages')).toBe(messagesBefore);
      expect(orchestrator.executeWorkflow.mock.calls.length).toBe(modelCallsBefore);
    } finally {
      db.exec('DROP TRIGGER e7_fail_link');
    }
  });
});
