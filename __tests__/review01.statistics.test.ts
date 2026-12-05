// @vitest-environment node
//
// REVIEW_01 Phase 0 (R1-01): wrong votes, statistics and settings, tests F2 to F10.
// Real analytics databases, real routes, real configuration, in a temporary folder.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';

let env: Review01Env;
let tracker: InstanceType<typeof import('@/app/lib/strategy/analytics/tracker').StrategyAnalytics>;
let modeAnalytics: typeof import('@/app/lib/domain/modeAnalytics').modeAnalytics;
let memoryModule: typeof import('@/app/lib/memory');
let counter = 0;

function newDecision(strategyName = 'workflow') {
  counter += 1;
  return {
    id: `dec_stats_${counter}`,
    strategyName,
    timestamp: new Date(),
    selectedModel: 'biomistral-7b-instruct',
    temperature: 0.3,
    maxTokens: 1000,
    streaming: false,
    enableTools: false,
    maxToolLoops: 0,
    reasoning: 'test',
    confidence: 0.9,
    complexityScore: 40,
  } as never;
}

const answer = (decisionId: string, extra: Record<string, unknown> = {}) => ({
  decisionId,
  responseQuality: 0.8,
  responseTime: 1000,
  tokensUsed: 100,
  errorOccurred: false,
  retryCount: 0,
  ...extra,
});

beforeAll(async () => {
  env = enterTempApp();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);

  memoryModule = await import('@/app/lib/memory');
  await memoryModule.initializeStorage();
  const { StrategyAnalytics } = await import('@/app/lib/strategy/analytics/tracker');
  tracker = new StrategyAnalytics();
  modeAnalytics = (await import('@/app/lib/domain/modeAnalytics')).modeAnalytics;
});

afterAll(() => {
  memoryModule.resetMemoryManagerForTests();
  env.cleanup();
  vi.restoreAllMocks();
});

afterEach(() => {
  delete process.env.LLM_REQUEST_TIMEOUT_MS;
  vi.useRealTimers();
});

describe('REVIEW_01 votes, statistics and settings (F2 to F10)', () => {
  it('F2: one decision and one vote on it count as one decision, and a later vote changes satisfaction, not the count', async () => {
    const name = 'f2-strategy';
    const decision = newDecision(name);
    await tracker.logDecision(decision);
    await tracker.logOutcome((decision as { id: string }).id, answer((decision as { id: string }).id));
    await tracker.logOutcome(
      (decision as { id: string }).id,
      answer((decision as { id: string }).id, { responseQuality: 0.95, userFeedback: 'positive' })
    );

    const afterVote = await tracker.getStrategyPerformance(name);
    expect(afterVote.totalDecisions).toBe(1);
    expect(afterVote.userSatisfaction).toBe(1);
    expect((await tracker.getFeedbackBreakdown(name)).total).toBe(1);

    // The operator changes the vote: the latest vote is the one that counts.
    await tracker.logOutcome(
      (decision as { id: string }).id,
      answer((decision as { id: string }).id, { responseQuality: 0.3, userFeedback: 'negative' })
    );
    const afterChange = await tracker.getStrategyPerformance(name);
    expect(afterChange.totalDecisions).toBe(1);
    expect(afterChange.userSatisfaction).toBe(0);
    expect(afterChange.averageQuality).toBeCloseTo(0.3, 5);
    const breakdown = await tracker.getFeedbackBreakdown(name);
    expect(breakdown).toMatchObject({ positive: 0, negative: 1, neutral: 0, total: 1 });
  });

  it('F3: a failed request with quality 0 is saved as 0, not 0.8', async () => {
    const decision = newDecision('f3-strategy');
    await tracker.logDecision(decision);
    await tracker.logOutcome(
      (decision as { id: string }).id,
      answer((decision as { id: string }).id, { responseQuality: 0, errorOccurred: true })
    );
    const row = (tracker as unknown as { db: import('better-sqlite3').Database }).db
      .prepare(`SELECT response_quality, error_occurred FROM strategy_outcomes WHERE decision_id = ?`)
      .get((decision as { id: string }).id) as { response_quality: number; error_occurred: number };
    expect(row.response_quality).toBe(0);
    expect(row.error_occurred).toBe(1);

    // A missing quality still gets the default.
    const other = newDecision('f3-strategy');
    await tracker.logDecision(other);
    await tracker.logOutcome(
      (other as { id: string }).id,
      answer((other as { id: string }).id, { responseQuality: undefined })
    );
    const defaulted = (tracker as unknown as { db: import('better-sqlite3').Database }).db
      .prepare(`SELECT response_quality FROM strategy_outcomes WHERE decision_id = ?`)
      .get((other as { id: string }).id) as { response_quality: number };
    expect(defaulted.response_quality).toBe(0.8);
  });

  it('F4: a vote for a mode record that does not exist is saved, and appears in the statistics', async () => {
    const mode = 'f4-mode';
    const saved = await modeAnalytics.updateFeedback('mode_missing_record', 'negative', {
      mode,
      modelUsed: 'biomistral-7b-instruct',
    });
    expect(saved).toEqual({ saved: true, created: true });
    const performance = await modeAnalytics.getModePerformance(mode);
    expect(performance.totalInteractions).toBe(1);
    expect(performance.feedbackBreakdown.negative).toBe(1);

    // With nothing to create it from, it says so instead of pretending.
    expect(await modeAnalytics.updateFeedback('mode_missing_other', 'positive')).toEqual({
      saved: false,
      created: false,
    });
  });

  it('F5: a vote reports what was saved, and a vote that saves nothing is an error', async () => {
    const { POST } = await import('@/app/api/feedback/route');
    const { NextRequest } = await import('next/server');
    const send = async (body: Record<string, unknown>) => {
      const response = await POST(
        new NextRequest('http://localhost/api/feedback', { method: 'POST', body: JSON.stringify(body) })
      );
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };

    // None saved: nothing on record matches.
    const none = await send({ feedback: 'positive', decisionId: 'unknown', messageId: 'm1' });
    expect(none.status).toBe(422);
    expect(none.json.success).toBe(false);

    // All saved: a known decision and a mode record.
    const decision = newDecision('f5-strategy');
    await tracker.logDecision(decision);
    const all = await send({
      feedback: 'positive',
      decisionId: (decision as { id: string }).id,
      modeInteractionId: 'mode_f5_all',
      mode: 'clinical-consult',
      modelUsed: 'biomistral-7b-instruct',
    });
    expect(all.status).toBe(200);
    expect(all.json).toMatchObject({ success: true, partial: false });
    expect(all.json.saved).toMatchObject({ strategyOutcome: true, modeTracking: true });

    // Some saved: the mode record fails but the strategy outcome is saved.
    const decisionTwo = newDecision('f5-strategy');
    await tracker.logDecision(decisionTwo);
    vi.spyOn(modeAnalytics, 'updateFeedback').mockRejectedValueOnce(new Error('mode database locked'));
    const some = await send({
      feedback: 'negative',
      decisionId: (decisionTwo as { id: string }).id,
      modeInteractionId: 'mode_f5_some',
      mode: 'clinical-consult',
      modelUsed: 'biomistral-7b-instruct',
    });
    expect(some.status).toBe(200);
    expect(some.json).toMatchObject({ success: true, partial: true });
    expect(some.json.saved).toMatchObject({ strategyOutcome: true, modeTracking: false });
    expect((some.json.failures as string[]).join(' ')).toMatch(/mode database locked/);

    // Everything attempted failed: an error, not success.
    vi.spyOn(modeAnalytics, 'updateFeedback').mockRejectedValueOnce(new Error('mode database locked'));
    const failed = await send({
      feedback: 'negative',
      decisionId: 'unknown',
      modeInteractionId: 'mode_f5_failed',
      mode: 'clinical-consult',
    });
    expect(failed.status).toBe(500);
    expect(failed.json.success).toBe(false);
  });

  it('F6: a quality of 0 and a "not helpful" vote show 0, not 0.8', async () => {
    const mode = 'f6-mode';
    await modeAnalytics.logInteraction({
      id: 'mode_f6_one',
      mode,
      modelUsed: 'biomistral-7b-instruct',
      responseQuality: 0,
      responseTime: 100,
      tokensUsed: 10,
      userFeedback: 'negative',
    });
    const performance = await modeAnalytics.getModePerformance(mode);
    expect(performance.averageQuality).toBe(0);
    expect(performance.userSatisfaction).toBe(0);
    expect(performance.successRate).toBe(0);
  });

  it('F7: the analytics reply lists only strategies that exist', async () => {
    const { strategyManager } = await import('@/app/lib/strategy/manager');
    const { GET } = await import('@/app/api/analytics/route');
    const { NextRequest } = await import('next/server');
    const response = await GET(new NextRequest('http://localhost/api/analytics?type=strategies'));
    const body = (await response.json()) as { data: { strategies: Array<{ strategy: string }> } };
    const listed = body.data.strategies.map(s => s.strategy);
    expect(listed).toEqual(strategyManager.getAvailableStrategies());
    expect(listed).toEqual(['workflow']);
  });

  it('F8: a logged 5,000 ms answer appears in the speed figures', async () => {
    // Earlier tests in this file logged a few 1,000 ms answers, so log enough
    // 5,000 ms answers for the middle value to be exactly 5,000.
    for (let i = 0; i < 40; i += 1) {
      const decision = newDecision('f8-strategy');
      await tracker.logDecision(decision);
      await tracker.logOutcome(
        (decision as { id: string }).id,
        answer((decision as { id: string }).id, { responseTime: 5000 })
      );
    }
    const { getPerformanceSnapshot } = await import('@/app/lib/system/performance');
    const snapshot = await getPerformanceSnapshot(24);
    expect(snapshot.llmLatencyMs.p50).toBe(5000);
    expect(snapshot.llmLatencyMs.p99).toBe(5000);
    expect(snapshot.throughputPerHour.reduce((sum, row) => sum + row.requests, 0)).toBeGreaterThanOrEqual(40);
  });

  it('F9: no score appears without a vote: no data and answers-without-votes both show no score', async () => {
    const name = 'f9-strategy';
    // No data at all.
    const empty = await tracker.getStrategyPerformance(name);
    expect(empty).toMatchObject({
      totalDecisions: 0,
      voteCount: 0,
      averageQuality: null,
      userSatisfaction: null,
      successRate: null,
    });
    const emptyMode = await modeAnalytics.getModePerformance('f9-empty-mode');
    expect(emptyMode.averageQuality).toBeNull();
    expect(emptyMode.userSatisfaction).toBeNull();

    // Answers but no votes: still no score (it used to show 80 to 83%).
    const decision = newDecision(name);
    await tracker.logDecision(decision);
    await tracker.logOutcome((decision as { id: string }).id, answer((decision as { id: string }).id));
    const answered = await tracker.getStrategyPerformance(name);
    expect(answered.totalDecisions).toBe(1);
    expect(answered.voteCount).toBe(0);
    expect(answered.averageQuality).toBeNull();
    expect(answered.userSatisfaction).toBeNull();

    await modeAnalytics.logInteraction({
      id: 'mode_f9_answer',
      mode: 'f9-answered-mode',
      modelUsed: 'm',
      responseQuality: 0.8,
      responseTime: 1,
      tokensUsed: 1,
    });
    const answeredMode = await modeAnalytics.getModePerformance('f9-answered-mode');
    expect(answeredMode.totalInteractions).toBe(1);
    expect(answeredMode.averageQuality).toBeNull();
    expect(answeredMode.userSatisfaction).toBeNull();

    // A vote gives a score.
    await tracker.logOutcome(
      (decision as { id: string }).id,
      answer((decision as { id: string }).id, { responseQuality: 0.95, userFeedback: 'positive' })
    );
    const voted = await tracker.getStrategyPerformance(name);
    expect(voted.averageQuality).toBeCloseTo(0.95, 5);
    expect(voted.userSatisfaction).toBe(1);
  });

  it('F17: votes never change temperature, token limit or tool use, and a "not helpful" vote is flagged (R1-50, D16)', async () => {
    const { POST } = await import('@/app/api/feedback/route');
    const { NextRequest } = await import('next/server');
    const { WorkflowStrategy } = await import('@/app/lib/strategy/implementations/workflowStrategy');
    const { AdaptiveStrategy } = await import('@/app/lib/strategy/implementations/adaptiveStrategy');
    const { ParameterTuner } = await import('@/app/lib/learning/parameterTuner');
    const { QualityPredictor } = await import('@/app/lib/learning/qualityPredictor');
    const send = async (body: Record<string, unknown>) => {
      const response = await POST(
        new NextRequest('http://localhost/api/feedback', { method: 'POST', body: JSON.stringify(body) })
      );
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    const context = {
      userMessage: 'What are the indications for total knee arthroplasty surgery in a 68 year old?',
      conversationHistory: [],
      detectedMode: 'clinical-consult',
      detectedDomain: null,
      detectedFileType: 'unknown',
      complexity: 'complex',
      complexityScore: 60,
      confidence: 0.9,
      availableModels: [],
      systemResources: { availableRAM: 32000, availableGPU: false, gpuLayers: 0, cpuThreads: 8, cpuUsage: 10, onBattery: false },
      conversationMetadata: { id: 'c', messageCount: 0, totalTokens: 0, averageResponseTime: 0 },
    } as never;
    const settingsOf = (d: Record<string, unknown>) => ({
      temperature: d.temperature,
      maxTokens: d.maxTokens,
      enableTools: d.enableTools,
      chain: (d.modelChain as { steps: Array<{ temperature?: number; maxTokens?: number }> } | undefined)?.steps.map(
        step => [step.temperature, step.maxTokens]
      ),
    });

    const workflow = new WorkflowStrategy();
    const adaptive = new AdaptiveStrategy();
    const beforeWorkflow = (await workflow.decide(context)) as unknown as Record<string, unknown>;
    const beforeAdaptive = (await adaptive.decide(context)) as unknown as Record<string, unknown>;
    const theme = (beforeWorkflow.metadata as { detectedTheme: string }).detectedTheme;

    // Twelve votes, all carrying the settings an old vote would have taught the tuner.
    const decision = newDecision('f17-strategy');
    await tracker.logDecision(decision);
    for (let i = 0; i < 12; i += 1) {
      const result = await send({
        feedback: 'positive',
        decisionId: (decision as { id: string }).id,
        theme,
        complexity: 60,
        temperature: 0.9,
        maxTokens: 3000,
        toolsEnabled: true,
        modelUsed: 'biomistral-7b-instruct',
        userMessage: 'knee replacement question',
      });
      expect(result.status).toBe(200);
      // The reply no longer claims that the tuner or the predictor learned from the vote.
      expect(result.json.saved).not.toHaveProperty('parameterTuning');
      expect(result.json.saved).not.toHaveProperty('qualityPrediction');
      expect(result.json.learningUpdated).not.toHaveProperty('parameterTuning');
      expect(result.json.learningUpdated).not.toHaveProperty('qualityPrediction');
    }

    // The next answers use the same temperature, token limit and tool use.
    const afterWorkflow = (await workflow.decide(context)) as unknown as Record<string, unknown>;
    const afterAdaptive = (await adaptive.decide(context)) as unknown as Record<string, unknown>;
    expect(settingsOf(afterWorkflow)).toEqual(settingsOf(beforeWorkflow));
    expect(settingsOf(afterAdaptive)).toEqual(settingsOf(beforeAdaptive));

    // The tuner and the predictor stored nothing from the votes.
    expect(await new ParameterTuner().getParameterAnalytics()).toEqual([]);
    expect(await new QualityPredictor().getQualityAnalytics()).toEqual([]);

    // A "not helpful" vote that was stored is flagged, and reads back as a vote on the decision.
    const flagged = newDecision('f17-strategy');
    await tracker.logDecision(flagged);
    const negative = await send({ feedback: 'negative', decisionId: (flagged as { id: string }).id });
    expect(negative.status).toBe(200);
    expect(negative.json.flaggedForReview).toBe(true);
    expect((await tracker.getFeedbackBreakdown('f17-strategy')).negative).toBe(1);

    // A helpful vote is not flagged, and a vote that was not stored is not flagged either.
    const positive = await send({ feedback: 'positive', decisionId: (decision as { id: string }).id });
    expect(positive.json.flaggedForReview).toBe(false);
    const notStored = await send({ feedback: 'negative', decisionId: 'unknown' });
    expect(notStored.status).toBe(422);
    expect(notStored.json.flaggedForReview).toBeUndefined();

    // The analytics reply has no tuner or predictor figures.
    const { GET } = await import('@/app/api/analytics/route');
    const reply = await GET(new NextRequest('http://localhost/api/analytics?type=all'));
    const body = (await reply.json()) as { data: Record<string, unknown> };
    expect(body.data).not.toHaveProperty('parameters');
    expect(body.data).not.toHaveProperty('quality');
  });

  it('F10: a 60-minute time limit is reported and cut to 30 minutes, and a call still running at 30 minutes stops with a clear message', async () => {
    const { getLlmRequestTimeoutMs, resetLlmTimeoutWarningsForTests } = await import('@/app/lib/llm/config');
    const { fetchWithModelTimeout, ModelCallTimeoutError } = await import('@/app/lib/llm/timeout');
    const warn = vi.spyOn(console, 'warn');

    // The default is 30 minutes.
    expect(getLlmRequestTimeoutMs()).toBe(30 * 60 * 1000);

    // The old setting in .env.local: 60 minutes. It is cut and the cut is reported.
    resetLlmTimeoutWarningsForTests();
    warn.mockClear();
    process.env.LLM_REQUEST_TIMEOUT_MS = String(60 * 60 * 1000);
    expect(getLlmRequestTimeoutMs()).toBe(30 * 60 * 1000);
    const message = warn.mock.calls.map(call => String(call[0])).join(' ');
    expect(message).toMatch(/LLM_REQUEST_TIMEOUT_MS=3600000/);
    expect(message).toMatch(/60 min/);
    expect(message).toMatch(/30 min/);

    // A call still running at 30 minutes is stopped with a clear message.
    delete process.env.LLM_REQUEST_TIMEOUT_MS;
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          })
      )
    );
    const pending = fetchWithModelTimeout('http://localhost:8080/v1/chat/completions', { method: 'POST' });
    const assertion = expect(pending).rejects.toThrow(/did not answer within 30 minutes and was stopped/);
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000 - 1);
    expect(vi.getTimerCount()).toBe(1); // still waiting one millisecond before the limit
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    await expect(pending).rejects.toBeInstanceOf(ModelCallTimeoutError);
    vi.unstubAllGlobals();
  });
});
