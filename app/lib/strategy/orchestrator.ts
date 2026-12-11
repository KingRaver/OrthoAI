// app/lib/strategy/orchestrator.ts
import { StrategyDecision } from './types';
import { ModelChainWorkflow, type ChainFailedStep } from './workflows/chain';
import { EnsembleWorkflow } from './workflows/ensemble';
import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import type { WorkflowRunOptions } from './workflows/events';

type CombinedWorkflowMetadata = {
  type: 'combined';
  ensemble: {
    confidence: number | null;
    agreement: number | null;
    selectedModel: string;
    lowConsensus: boolean;
    comparisonFailed?: boolean;
    failedModels?: string[];
  };
  chain: {
    steps: number;
    totalTime: number;
    failedSteps: ChainFailedStep[];
  };
};

type ChainWorkflowMetadata = {
  type: 'chain';
  steps: number;
  totalTime: number;
  failedSteps: ChainFailedStep[];
};

type EnsembleWorkflowMetadata = {
  type: 'ensemble';
  confidence: number | null;
  agreement: number | null;
  selectedModel: string;
  lowConsensus: boolean;
  comparisonFailed?: boolean;
  failedModels?: string[];
};

export type WorkflowMetadata = CombinedWorkflowMetadata | ChainWorkflowMetadata | EnsembleWorkflowMetadata;

/**
 * Multi-Model Workflow Orchestrator
 * Coordinates chain/ensemble execution
 */

export class MultiModelOrchestrator {
  static async executeWorkflow(
    decision: StrategyDecision,
    messages: ChatCompletionMessageParam[],
    userQuestion: string,
    run: WorkflowRunOptions = {}
  ): Promise<{
    response: string;
    /** The model whose text is the answer (the last step that produced text, or the ensemble winner). */
    answeringModel: string;
    workflowMetadata: WorkflowMetadata;
    tokensUsed: number;
  }> {
    if (decision.modelChain?.enabled && decision.ensembleConfig?.enabled) {
      const ensembleConfig = decision.ensembleConfig;
      const ensembleResult = await EnsembleWorkflow.executeEnsemble(
        ensembleConfig,
        messages,
        userQuestion,
        { maxTokens: decision.maxTokens, signal: run.signal, onEvent: run.onEvent }
      );

      const chainConfig = decision.modelChain;
      const chainResult = await ModelChainWorkflow.executeChain(chainConfig, messages, {
        maxTotalTokens: decision.maxTokens,
        initialResponse: ensembleResult.response,
        ...run
      });

      return {
        response: chainResult.finalResponse,
        answeringModel: chainResult.answeringModel,
        workflowMetadata: {
          type: 'combined',
          ensemble: {
            confidence: ensembleResult.confidence,
            agreement: ensembleResult.modelAgreement,
            selectedModel: ensembleResult.voteBreakdown.selectedModel,
            lowConsensus: ensembleResult.voteBreakdown.lowConsensus,
            comparisonFailed: ensembleResult.voteBreakdown.comparisonFailed,
            failedModels: ensembleResult.failedModels
          },
          chain: {
            steps: chainResult.chainResults.length,
            totalTime: chainResult.executionTime,
            failedSteps: chainResult.failedSteps
          }
        },
        tokensUsed: chainResult.totalTokens + ensembleResult.votes.reduce((sum, v) => sum + v.tokensUsed, 0)
      };
    }

    if (decision.modelChain?.enabled) {
      const chainConfig = decision.modelChain;
      const chainResult = await ModelChainWorkflow.executeChain(chainConfig, messages, {
        maxTotalTokens: decision.maxTokens,
        ...run
      });
      
      return {
        response: chainResult.finalResponse,
        answeringModel: chainResult.answeringModel,
        workflowMetadata: {
          type: 'chain',
          steps: chainResult.chainResults.length,
          totalTime: chainResult.executionTime,
          failedSteps: chainResult.failedSteps
        },
        tokensUsed: chainResult.totalTokens
      };
    }

    if (decision.ensembleConfig?.enabled) {
      const ensembleConfig = decision.ensembleConfig;
      const ensembleResult = await EnsembleWorkflow.executeEnsemble(
        ensembleConfig,
        messages,
        userQuestion,
        { maxTokens: decision.maxTokens, signal: run.signal, onEvent: run.onEvent }
      );

      return {
        response: ensembleResult.response,
        answeringModel: ensembleResult.voteBreakdown.selectedModel,
        workflowMetadata: {
          type: 'ensemble',
          confidence: ensembleResult.confidence,
          agreement: ensembleResult.modelAgreement,
          selectedModel: ensembleResult.voteBreakdown.selectedModel,
          lowConsensus: ensembleResult.voteBreakdown.lowConsensus,
          comparisonFailed: ensembleResult.voteBreakdown.comparisonFailed,
          failedModels: ensembleResult.failedModels
        },
        tokensUsed: ensembleResult.votes.reduce((sum, v) => sum + v.tokensUsed, 0)
      };
    }

    throw new Error('No workflow configured in decision');
  }
}

// Update StrategyManager to use orchestrator
export async function executeWithWorkflow(
  decision: StrategyDecision,
  messages: ChatCompletionMessageParam[],
  question: string
): Promise<string> {
  if (decision.modelChain?.enabled || decision.ensembleConfig?.enabled) {
    const result = await MultiModelOrchestrator.executeWorkflow(decision, messages, question);
    return result.response;
  }
  // Single model fallback (handled by LLM route)
  return '';
}
