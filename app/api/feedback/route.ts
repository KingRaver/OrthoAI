import { NextRequest, NextResponse } from 'next/server';
import { strategyManager } from '@/app/lib/strategy/manager';
import { patternRecognizer } from '@/app/lib/learning/patternRecognition';
import { parameterTuner } from '@/app/lib/learning/parameterTuner';
import { qualityPredictor } from '@/app/lib/learning/qualityPredictor';
import { modeAnalytics } from '@/app/lib/domain/modeAnalytics';

/**
 * Feedback API Endpoint
 * Captures user feedback for continuous learning and adaptation
 *
 * IMPORTANT: Handles both strategy and mode voting independently:
 * - Strategy votes: decisionId starts with 'dec_' (or 'fallback_') → strategy_analytics.db
 * - Mode votes: decisionId starts with 'mode_' → mode_analytics.db
 *
 * This separation prevents FOREIGN KEY constraint errors when voting in
 * Auto mode without Strategy enabled.
 */

export async function POST(req: NextRequest) {
  try {
    const {
      messageId,
      decisionId,
      modeInteractionId,
      feedback,
      content,
      timestamp,
      // Additional learning context
      theme,
      complexity,
      temperature,
      maxTokens,
      toolsEnabled,
      modelUsed,
      responseTime,
      tokensUsed,
      userMessage,
      conversationId,
      mode // Track interaction mode (clinical-consult, treatment-decision, surgical-planning, complications-risk, imaging-dx, rehab-rtp, evidence-brief, auto)
    } = await req.json();

    if (!feedback) {
      return NextResponse.json(
        { error: 'Missing required field: feedback' },
        { status: 400 }
      );
    }

    // Calculate quality score based on feedback
    const qualityScore = feedback === 'positive' ? 0.95 : feedback === 'negative' ? 0.3 : 0.7;

    // Check if we have a valid strategy decision ID
    const hasValidDecisionId = decisionId &&
                                decisionId !== 'undefined' &&
                                decisionId !== 'null' &&
                                (decisionId.startsWith('dec_') || decisionId.startsWith('fallback_')); // Strategy decisions start with 'dec_'

    // R1-22: record which parts of the vote were actually saved. A vote that saves
    // nothing is reported as a failure, never as a success.
    const saved = {
      strategyOutcome: false,
      themePattern: false,
      parameterTuning: false,
      qualityPrediction: false,
      modeTracking: false,
    };
    const failures: string[] = [];
    const attempt = async (part: keyof typeof saved, work: () => Promise<boolean | void>) => {
      try {
        const result = await work();
        saved[part] = result !== false;
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[Feedback] ${part} was not saved:`, message);
        failures.push(`${part}: ${message}`);
      }
    };

    // Update the strategy outcome ONLY if we have a valid strategy decision
    // (Strategy was enabled during this interaction)
    if (hasValidDecisionId) {
      await attempt('strategyOutcome', async () => {
        await strategyManager.logOutcome(decisionId, {
          decisionId,
          responseQuality: qualityScore,
          responseTime: responseTime || 0,
          tokensUsed: tokensUsed || 0,
          errorOccurred: false,
          retryCount: 0,
          userFeedback: feedback
        });
        console.log(`[Feedback] Strategy outcome logged for decision ${decisionId}`);
      });
    } else {
      console.log(`[Feedback] No strategy decision (using mode ${mode || 'auto'} without strategy enabled)`);
    }

    // Record pattern recognition feedback for theme learning
    if (theme && userMessage) {
      await attempt('themePattern', () =>
        patternRecognizer.recordThemeFeedback(
          theme,
          userMessage,
          modelUsed || 'unknown',
          qualityScore,
          feedback,
          complexity,
          typeof conversationId === 'string' ? conversationId : undefined
        )
      );
    }

    // Record parameter tuning experiment for dynamic learning
    if (theme && complexity !== undefined && temperature !== undefined) {
      await attempt('parameterTuning', () =>
        parameterTuner.recordExperiment(
          decisionId,
          theme,
          complexity,
          temperature,
          maxTokens || 8000,
          toolsEnabled || false,
          qualityScore,
          feedback,
          responseTime,
          tokensUsed
        )
      );
    }

    // Record outcome for quality prediction model
    if (theme && complexity !== undefined && modelUsed && temperature !== undefined) {
      await attempt('qualityPrediction', () =>
        qualityPredictor.recordOutcome(
          theme,
          complexity,
          modelUsed,
          temperature,
          maxTokens || 8000,
          toolsEnabled || false,
          qualityScore,
          feedback,
          responseTime,
          tokensUsed
        )
      );
    }

    // Record mode interaction feedback (for clinical-consult, surgical-planning, complications-risk, imaging-dx, rehab-rtp, evidence-brief, auto modes)
    const resolvedModeInteractionId =
      typeof modeInteractionId === 'string' && modeInteractionId.startsWith('mode_')
        ? modeInteractionId
        : (typeof decisionId === 'string' && decisionId.startsWith('mode_') ? decisionId : null);

    if (resolvedModeInteractionId && !mode) {
      console.warn('[Feedback] modeInteractionId present but mode field missing — mode analytics update skipped');
    }

    if (mode && resolvedModeInteractionId) {
      // R1-21: if the record is missing it is created from the mode and model sent with the vote.
      await attempt('modeTracking', async () => {
        const result = await modeAnalytics.updateFeedback(resolvedModeInteractionId, feedback, {
          mode,
          modelUsed,
        });
        console.log(`[Feedback] Mode ${mode} feedback: ${feedback} (quality: ${qualityScore}) via ${resolvedModeInteractionId}`);
        return result.saved;
      });
    }

    const savedAny = Object.values(saved).some(Boolean);
    if (!savedAny) {
      const attempted = failures.length > 0;
      return NextResponse.json(
        {
          success: false,
          error: attempted
            ? 'Your vote could not be saved.'
            : 'Your vote was not saved: it did not match any answer on record.',
          saved,
          failures,
        },
        { status: attempted ? 500 : 422 }
      );
    }

    console.log(`[Feedback] User ${feedback} feedback recorded for decision ${decisionId} (theme: ${theme}, mode: ${mode || 'none'}, quality: ${qualityScore})`);

    return NextResponse.json({
      success: true,
      partial: failures.length > 0,
      message: failures.length > 0
        ? 'Feedback partly saved'
        : 'Feedback recorded and learning updated',
      decisionId,
      feedback,
      qualityScore,
      saved,
      failures,
      learningUpdated: {
        themePattern: saved.themePattern,
        parameterTuning: saved.parameterTuning,
        qualityPrediction: saved.qualityPrediction,
        modeTracking: saved.modeTracking
      }
    });

  } catch (error: unknown) {
    console.error('[Feedback API] Error:', error);
    const message = error instanceof Error ? error.message : 'Failed to record feedback';
    return NextResponse.json(
      { error: message },
      { status: 500 }
    );
  }
}
