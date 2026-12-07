import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { strategyManager } from '@/app/lib/strategy/manager';
import { patternRecognizer } from '@/app/lib/learning/patternRecognition';
import { modeAnalytics } from '@/app/lib/domain/modeAnalytics';
import { getStorage } from '@/app/lib/memory';

/**
 * Feedback API Endpoint
 * Captures user votes. R1-50 (D16): a vote never changes a setting (temperature, token
 * limit, tool use). It is stored, and a "not helpful" vote flags the answer for the
 * operator's review.
 *
 * IMPORTANT: Handles both strategy and mode voting independently:
 * - Strategy votes: decisionId starts with 'dec_' (or 'fallback_') → strategy_analytics.db
 * - Mode votes: decisionId starts with 'mode_' → mode_analytics.db
 *
 * This separation prevents FOREIGN KEY constraint errors when voting in
 * Auto mode without Strategy enabled.
 */

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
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

    // R1-53: a vote can only be tied to a conversation the signed-in user owns.
    const ownedConversationId =
      typeof conversationId === 'string' &&
      getStorage().getConversationOwnership(conversationId)?.ownerUserId === auth.user.id
        ? conversationId
        : undefined;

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
          modelUsed || 'unknown',
          qualityScore,
          feedback,
          complexity,
          ownedConversationId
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

    // R1-50 (D16): a "not helpful" vote that was stored flags its answer for review.
    // The flag is read back from the stored vote (R1-45 lists flagged answers). It changes no setting.
    const flaggedForReview = feedback === 'negative' && (saved.strategyOutcome || saved.modeTracking);

    console.log(`[Feedback] User ${feedback} feedback recorded for decision ${decisionId} (theme: ${theme}, mode: ${mode || 'none'}, quality: ${qualityScore})`);

    return NextResponse.json({
      success: true,
      partial: failures.length > 0,
      message: failures.length > 0
        ? 'Feedback partly saved'
        : 'Feedback recorded',
      decisionId,
      feedback,
      qualityScore,
      saved,
      failures,
      flaggedForReview,
      learningUpdated: {
        themePattern: saved.themePattern,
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
