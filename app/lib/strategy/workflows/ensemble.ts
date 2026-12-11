// app/lib/strategy/workflows/ensemble.ts
import { EnsembleConfig } from '../types';
import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import { getConfiguredModelBaseUrl, getDefaultModel, getLlmChatUrlForModel } from '@/app/lib/llm/config';
import { fetchWithModelTimeout, ModelCallCancelledError, ModelCallTimeoutError } from '@/app/lib/llm/timeout';
import { fitRequestToModel } from '@/app/lib/llm/contextSize';
import { judgeDrafts } from './judge';
import type { WorkflowRunOptions } from './events';

type LlmChatRequest = {
  model: string;
  messages: ChatCompletionMessageParam[];
  temperature: number;
  stream: boolean;
  max_tokens?: number;
};

type LlmChatResponse = {
  choices: Array<{ message?: { content?: string | null } | null }>;
  usage?: { total_tokens?: number | null } | null;
};

/**
 * Ensemble Workflow
 * Parallel model responses → the main model compares their diagnoses and plans (R02-L5, judge.ts)
 * Uses fetch directly (like streaming endpoint) to avoid SDK timeout issues
 */

export class EnsembleWorkflow {
  static async executeEnsemble(
    config: EnsembleConfig,
    messages: ChatCompletionMessageParam[],
    question: string,
    options: { maxTokens?: number } & WorkflowRunOptions = {},
  ): Promise<EnsembleResult> {
    const startTime = Date.now();
    if (options.signal?.aborted) throw new ModelCallCancelledError();
    const primaryModel = getDefaultModel();
    const models = [...new Set(config.models)];
    const results = await Promise.allSettled(
      models.map(async model => {
        options.onEvent?.({ type: 'progress', phase: 'ensemble', model, status: 'started' });
        try {
          if (model !== primaryModel && !getConfiguredModelBaseUrl(model)) {
            throw new Error('Model endpoint is not configured');
          }
          const response = await this.runModelResponse(model, messages, options.maxTokens, options.signal);
          options.onEvent?.({ type: 'progress', phase: 'ensemble', model, status: 'done' });
          return response;
        } catch (error) {
          options.onEvent?.({ type: 'progress', phase: 'ensemble', model, status: 'failed' });
          throw error;
        }
      })
    );
    // Cancel stops the whole workflow; the failures it caused are not reported as model failures.
    if (options.signal?.aborted) throw new ModelCallCancelledError();

    const successfulResults = results
      .filter((r): r is PromiseFulfilledResult<ModelResponse> => r.status === 'fulfilled')
      .map(r => r.value);

    // Log failures for debugging
    const failedResults = results
      .map((r, i) => ({ result: r, model: models[i] }))
      .filter((r): r is { result: PromiseRejectedResult; model: string } => r.result.status === 'rejected');

    if (failedResults.length > 0) {
      console.error('[Ensemble] Model failures:');
      failedResults.forEach(({ model, result }) => {
        console.error(`  - ${model}: ${result.reason?.message || result.reason}`);
      });
    }

    if (successfulResults.length === 0) {
      const failureDetails = failedResults
        .map(({ model, result }) => `${model}: ${result.reason?.message || result.reason}`)
        .join('; ');
      throw new Error(`All ensemble models failed: ${failureDetails}`);
    }

    const votingResult = await this.calculateConsensus(successfulResults, config, question, options);
    const executionTime = Date.now() - startTime;

    const consensusThreshold = config.minConsensusThreshold || 0.7;
    // Any difference in diagnosis or plan between two drafts is low consensus, however many others agree.
    const lowConsensus = votingResult.modelAgreement === null
      || votingResult.modelAgreement < consensusThreshold
      || votingResult.disagreement;

    return {
      response: votingResult.response,
      confidence: votingResult.confidence,
      votes: successfulResults,
      failedModels: failedResults.map(({ model }) => model),
      voteBreakdown: {
        selectedModel: votingResult.selectedModel,
        strategy: config.votingStrategy,
        modelAgreement: votingResult.modelAgreement,
        lowConsensus,
        comparisonFailed: votingResult.comparisonFailed
      },
      executionTime,
      modelAgreement: votingResult.modelAgreement
    };
  }

  private static async runModelResponse(
    model: string,
    messages: ChatCompletionMessageParam[],
    maxTokens?: number,
    signal?: AbortSignal
  ): Promise<ModelResponse> {
    // Enhance messages: add instruction to system, request comprehensive output from user
    const enhancedMessages = messages.map((msg, idx) => {
      // Add anti-echo instruction to system message
      if (msg.role === 'system' && typeof msg.content === 'string') {
        return {
          ...msg,
          content: msg.content + '\n\nIMPORTANT: Do NOT repeat or echo these instructions. Respond directly to the user query with clinical content only.'
        };
      }
      // Request comprehensive output in user message
      if (idx === messages.length - 1 && msg.role === 'user' && typeof msg.content === 'string') {
        return {
          ...msg,
          content: msg.content + '\n\nProvide a comprehensive, detailed clinical response. Do not truncate or abbreviate.'
        };
      }
      return msg;
    });

    // Ensure minimum 4000 tokens to avoid truncation
    const effectiveMaxTokens = Math.max(4000, maxTokens || 8000);

    // R1-27: prompt plus reply must fit this model's context size; the reply limit is lowered if needed.
    const fit = await fitRequestToModel(model, enhancedMessages, effectiveMaxTokens);

    const body: LlmChatRequest = {
      model,
      messages: enhancedMessages,
      temperature: 0.3,
      stream: false,
      max_tokens: fit.maxTokens,
    };

    // Undici is configured globally in instrumentation.ts with no timeouts
    const chatUrl = getLlmChatUrlForModel(model);
    let fetchResponse: Response;
    try {
      fetchResponse = await fetchWithModelTimeout(chatUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connection': 'keep-alive'
        },
        body: JSON.stringify(body),
        signal
      });
    } catch (fetchError) {
      if (fetchError instanceof ModelCallTimeoutError || fetchError instanceof ModelCallCancelledError) throw fetchError;
      const errMsg = fetchError instanceof Error ? fetchError.message : String(fetchError);
      throw new Error(`[${model}] Network error connecting to ${chatUrl}: ${errMsg}`);
    }

    if (!fetchResponse.ok) {
      const error = await fetchResponse.text();
      throw new Error(`[${model}] LLM server error ${fetchResponse.status}: ${error}`);
    }

    const response = (await fetchResponse.json()) as LlmChatResponse;

    const content = response.choices?.[0]?.message?.content?.trim();
    if (!content) throw new Error('Model returned an empty answer');
    return { model, tokensUsed: response.usage?.total_tokens ?? 0, response: content };
  }

  private static async calculateConsensus(
    votes: ModelResponse[],
    config: EnsembleConfig,
    question: string,
    run: WorkflowRunOptions
  ): Promise<ConsensusResult> {
    const weights = config.weights || {};
    const weightOf = (index: number) => weights[votes[index].model] || 1.0;

    if (votes.length === 1) {
      return { response: votes[0].response, confidence: null, modelAgreement: null, disagreement: false, comparisonFailed: false, selectedModel: votes[0].model };
    }

    const judge = getDefaultModel();
    run.onEvent?.({ type: 'progress', phase: 'compare', model: judge, status: 'started' });
    const pairs = await judgeDrafts(judge, question, votes.map(vote => vote.response), run.signal);
    run.onEvent?.({ type: 'progress', phase: 'compare', model: judge, status: pairs ? 'done' : 'failed' });

    // How far each draft agrees with the others; null when they could not be compared.
    const support = votes.map((_, index) => {
      if (!pairs) return null;
      const own = pairs.filter(pair => pair.first === index || pair.second === index);
      return own.reduce((sum, pair) => sum + pair.agreement, 0) / own.length;
    });

    // 'best-of' goes by weight alone, 'majority' by agreement alone, the others by both.
    // Without a comparison, only the weights are left.
    const scored = votes.map((_, index) => {
      const agreement = support[index];
      let score = weightOf(index);
      if (agreement !== null && config.votingStrategy === 'majority') score = agreement;
      else if (agreement !== null && config.votingStrategy !== 'best-of') score = agreement * weightOf(index);
      return { index, score };
    });
    const winner = scored.reduce((best, cur) =>
      cur.score > best.score || (cur.score === best.score && weightOf(cur.index) > weightOf(best.index)) ? cur : best
    );

    return {
      response: votes[winner.index].response,
      confidence: support[winner.index],
      modelAgreement: pairs ? pairs.reduce((sum, pair) => sum + pair.agreement, 0) / pairs.length : null,
      disagreement: Boolean(pairs?.some(pair => pair.agreement < 1)),
      comparisonFailed: !pairs,
      selectedModel: votes[winner.index].model
    };
  }
}

export interface ModelResponse {
  model: string;
  response: string;
  tokensUsed: number;
}

export interface ConsensusResult {
  response: string;
  confidence: number | null;
  modelAgreement: number | null;
  /** True when two drafts differ on the diagnosis or the plan. */
  disagreement: boolean;
  /** True when there were two or more drafts and they could not be compared. */
  comparisonFailed: boolean;
  selectedModel: string;
}

export interface EnsembleResult {
  response: string;
  confidence: number | null;
  votes: ModelResponse[];
  failedModels: string[];
  voteBreakdown: {
    selectedModel: string;
    strategy?: string;
    modelAgreement: number | null;
    lowConsensus: boolean;
    comparisonFailed?: boolean;
  };
  executionTime: number;
  modelAgreement: number | null;
}
