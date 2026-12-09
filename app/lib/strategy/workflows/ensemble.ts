// app/lib/strategy/workflows/ensemble.ts
import { EnsembleConfig } from '../types';
import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import { getConfiguredModelBaseUrl, getDefaultModel, getLlmChatUrlForModel } from '@/app/lib/llm/config';
import { fetchWithModelTimeout, ModelCallCancelledError, ModelCallTimeoutError } from '@/app/lib/llm/timeout';
import { fitRequestToModel } from '@/app/lib/llm/contextSize';
import { getSharedEmbeddings } from '@/app/lib/memory/rag/embeddings';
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
 * Parallel model responses → similarity-based consensus selection
 * Uses fetch directly (like streaming endpoint) to avoid SDK timeout issues
 */

export class EnsembleWorkflow {
  static async executeEnsemble(
    config: EnsembleConfig,
    messages: ChatCompletionMessageParam[],
    _question: string,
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

    const votingResult = await this.calculateConsensus(successfulResults, config);
    const executionTime = Date.now() - startTime;

    const consensusThreshold = config.minConsensusThreshold || 0.7;
    const lowConsensus = votingResult.modelAgreement === null || votingResult.modelAgreement < consensusThreshold;

    return {
      response: votingResult.response,
      confidence: votingResult.confidence,
      votes: successfulResults,
      failedModels: failedResults.map(({ model }) => model),
      voteBreakdown: {
        selectedModel: votingResult.selectedModel,
        strategy: config.votingStrategy,
        modelAgreement: votingResult.modelAgreement,
        lowConsensus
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
    config: EnsembleConfig
  ): Promise<ConsensusResult> {
    const weights = config.weights || {};

    if (votes.length === 1) {
      return { response: votes[0].response, confidence: null, modelAgreement: null, selectedModel: votes[0].model };
    }

    const similarities: number[][] = votes.map(() => votes.map(() => 0));
    try {
      const embeddings = getSharedEmbeddings();
      const vectors = await Promise.all(votes.map(vote => embeddings.embed(vote.response)));

      for (let i = 0; i < votes.length; i++) {
        for (let j = i + 1; j < votes.length; j++) {
          const sim = this.cosineSimilarity(vectors[i], vectors[j]);
          similarities[i][j] = sim;
          similarities[j][i] = sim;
        }
      }
    } catch (error) {
      void error;
      // Fallback to lexical similarity if embeddings are unavailable
      for (let i = 0; i < votes.length; i++) {
        for (let j = i + 1; j < votes.length; j++) {
          const sim = this.jaccardSimilarity(votes[i].response, votes[j].response);
          similarities[i][j] = sim;
          similarities[j][i] = sim;
        }
      }
    }

    const avgSimilarity = votes.map((_, i) => {
      const total = similarities[i].reduce((sum, val, idx) => idx === i ? sum : sum + val, 0);
      return total / (votes.length - 1);
    });

    const modelAgreement = avgSimilarity.reduce((sum, v) => sum + v, 0) / avgSimilarity.length;

    // Score per strategy
    const scored = votes.map((vote, i) => {
      const weight = weights[vote.model] || 1.0;
      let score = avgSimilarity[i];
      if (config.votingStrategy === 'weighted' || config.votingStrategy === 'consensus') {
        score = avgSimilarity[i] * weight;
      } else if (config.votingStrategy === 'best-of') {
        score = weight;
      }
      return { index: i, model: vote.model, score };
    });

    // Majority strategy: pick most similar response
    if (config.votingStrategy === 'majority') {
      scored.forEach(s => { s.score = avgSimilarity[s.index]; });
    }

    const winner = scored.reduce((best, cur) => cur.score > best.score ? cur : best, scored[0]);

    return {
      response: votes[winner.index].response,
      confidence: Math.min(1, avgSimilarity[winner.index]),
      modelAgreement,
      selectedModel: winner.model
    };
  }

  private static tokenize(text: string): Set<string> {
    return new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(t => t.length > 3)
    );
  }

  private static jaccardSimilarity(a: string, b: string): number {
    const aSet = this.tokenize(a);
    const bSet = this.tokenize(b);
    if (aSet.size === 0 && bSet.size === 0) return 1;
    const intersection = new Set([...aSet].filter(x => bSet.has(x)));
    const unionSize = new Set([...aSet, ...bSet]).size;
    return unionSize === 0 ? 0 : intersection.size / unionSize;
  }

  private static cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
    }
    return Math.max(0, Math.min(1, dot));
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
  };
  executionTime: number;
  modelAgreement: number | null;
}
