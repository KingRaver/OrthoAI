// app/lib/strategy/implementations/workflowStrategy.ts
import { BaseStrategy } from '../baseStrategy';
import { StrategyAnalytics } from '../analytics/tracker';
import { patternRecognizer } from '@/app/lib/learning/patternRecognition';
import { StrategyDecision, StrategyContext } from '../types';
import type { ThemeDetectionResult } from '@/app/lib/learning/patternRecognition';
import { getSubspecialtyManager } from '@/app/lib/clinical/subspecialty';
import { getSecondModel } from '@/app/lib/llm/config';

/**
 * Workflow Strategy (Multi-Model Orchestration)
 * Single combined workflow: Ensemble draft → Chain refinement
 */

export class WorkflowStrategy extends BaseStrategy {
  name = 'workflow';
  priority = 115;
  type = 'workflow';

  private analytics = new StrategyAnalytics();

  async decide(context: StrategyContext): Promise<StrategyDecision> {
    const complexity = context.complexityScore || 50;
    const mode = context.detectedMode || 'clinical-consult';

    // Allow bypassing complex workflow for debugging
    const forceSimple = process.env.FORCE_SIMPLE_WORKFLOW === 'true';
    if (forceSimple) {
      console.log('[Workflow] FORCE_SIMPLE_WORKFLOW enabled - using single model');
      return this.buildSimpleDecision(complexity, mode);
    }

    try {
      // Only use simple path for truly trivial queries (greetings, etc.)
      // Clinical queries should always go through full workflow
      if (complexity < 30) {
        return this.buildSimpleDecision(complexity, mode);
      }

      const themeDetection = await patternRecognizer.detectTheme(
        context.userMessage,
        context.conversationId
      );
      console.log(`[Workflow] Theme detected: ${themeDetection.primaryTheme} (confidence: ${themeDetection.confidence.toFixed(2)})`);

      // R1-50 (D16): settings are fixed here. Votes never tune temperature, token limit or tool use.
      const decision = this.buildCombinedWorkflow(complexity, mode, themeDetection);
      console.log(`[Workflow] Selected combined workflow (conf: ${decision.confidence.toFixed(2)}) - ${decision.reasoning}`);

      return decision;
    } catch (error) {
      console.warn('[Workflow] ML lookup failed, falling back to combined workflow:', error);
      return complexity < 30
        ? this.buildSimpleDecision(complexity, mode)
        : this.buildCombinedWorkflow(complexity, mode, null);
    }
  }

  private buildSimpleDecision(
    complexity: number,
    mode: string
  ): StrategyDecision {
    console.log(`[Workflow] Building simple decision for complexity: ${complexity}`);
    return {
      id: this.generateId(),
      strategyName: this.name,
      timestamp: new Date(),
      selectedModel: 'biomistral-7b-instruct',
      temperature: 0.3,
      maxTokens: 8000, // Increased from 4000 to allow comprehensive responses
      streaming: true,
      enableTools: false,
      maxToolLoops: 0,
      reasoning: `Simple request (complexity: ${complexity}) - single-model response`,
      confidence: 0.75,
      complexityScore: complexity,
      metadata: {
        workflowType: 'single',
        mode
      }
    };
  }

  private buildCombinedWorkflow(
    complexity: number,
    mode: string,
    themeDetection: ThemeDetectionResult | null
  ): StrategyDecision {
    // R1-56 (D24): BioMistral drafts alone unless the operator sets LLM_SECOND_MODEL.
    const secondModel = getSecondModel();
    const ensembleModels = secondModel
      ? ['biomistral-7b-instruct', secondModel]
      : ['biomistral-7b-instruct'];
    const subspecialty = this.resolveSubspecialty(mode, themeDetection?.primaryTheme);
    const weightConfig = getSubspecialtyManager().getWeights(subspecialty);
    const weights: Record<string, number> = {
      'biomistral-7b-instruct': weightConfig.biomistral_weight
    };
    if (secondModel) weights[secondModel] = weightConfig.second_weight;

    const criticalThemes = ['guideline', 'surgery', 'comparative'];
    const isCritical = criticalThemes.some(t => themeDetection?.primaryTheme?.includes(t));
    const votingStrategy = isCritical ? 'consensus' : 'weighted';
    const minConsensusThreshold = isCritical ? 0.8 : 0.7;

    const chainSteps = [
      {
        model: 'biomistral-7b-instruct',
        role: 'refine' as const,
        maxTokens: 8000,
        temperature: 0.4,
        systemPromptSuffix: 'Refine and EXPAND the ensemble draft. Ensure comprehensive coverage of indications, techniques, outcomes, complications, and rehabilitation. Do NOT truncate - provide complete clinical detail.'
      },
      {
        model: 'biomistral-7b-instruct',
        role: 'review' as const,
        maxTokens: 8000,
        temperature: 0.3,
        systemPromptSuffix: 'Final expert review. Ensure the response is thorough, clinically rigorous, and complete. Add any missing confounders, limitations, or practical considerations. Preserve all content - do NOT shorten.'
      }
    ];

    const themeInfo = themeDetection
      ? ` | theme: ${themeDetection.primaryTheme}`
      : '';

    return {
      id: this.generateId(),
      strategyName: this.name,
      timestamp: new Date(),
      selectedModel: 'biomistral-7b-instruct',
      temperature: 0.4,
      maxTokens: 16000,
      streaming: false,
      enableTools: complexity > 50,
      maxToolLoops: 3,
      ensembleConfig: {
        enabled: true,
        models: ensembleModels,
        votingStrategy,
        weights,
        minConsensusThreshold
      },
      modelChain: {
        enabled: true,
        steps: chainSteps,
        mergeStrategy: 'last'
      },
      reasoning: `Combined workflow: ensemble draft + chain refinement (${chainSteps.length} steps, ${votingStrategy} voting) (complexity: ${complexity}${themeInfo})`,
      confidence: 0.92,
      complexityScore: complexity,
      metadata: {
        workflowType: 'combined',
        modelCount: ensembleModels.length,
        stepCount: chainSteps.length,
        votingStrategy,
        detectedTheme: themeDetection?.primaryTheme,
        themeConfidence: themeDetection?.confidence,
        subspecialty,
        mode
      }
    };
  }

  private resolveSubspecialty(mode: string, theme?: string): string {
    const normalizedMode = mode.toLowerCase();
    const normalizedTheme = (theme || '').toLowerCase();
    if (normalizedMode.includes('imaging') || normalizedTheme.includes('imaging')) return 'sports';
    if (normalizedMode.includes('rehab')) return 'sports';
    if (normalizedMode.includes('surgical') || normalizedTheme.includes('surgery')) return 'arthroplasty';
    if (normalizedTheme.includes('spine')) return 'spine';
    if (normalizedTheme.includes('fracture') || normalizedTheme.includes('trauma')) return 'trauma';
    return 'general';
  }

  async updateFromFeedback(
    decisionId: string,
    feedback: 'positive' | 'negative' | 'neutral',
    qualityScore?: number
  ): Promise<void> {
    await this.analytics.logOutcome(decisionId, {
      decisionId,
      responseQuality: qualityScore || (feedback === 'positive' ? 0.9 : feedback === 'negative' ? 0.4 : 0.7),
      userFeedback: feedback,
      responseTime: 0,
      tokensUsed: 0,
      errorOccurred: feedback === 'negative',
      retryCount: 0
    });
  }
}
