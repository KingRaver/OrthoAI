import { requireUser } from '@/app/lib/auth/guard';
import { NextRequest, NextResponse } from 'next/server';
import { getMemoryManager, getStorage } from '../../lib/memory';
import { getTools, executeTools } from '../../lib/tools';
import { buildContextForLLMCall } from '../../lib/domain/contextBuilder';
import { strategyManager } from '@/app/lib/strategy/manager';
import type { StrategyDecision } from '@/app/lib/strategy/types';
import OpenAI from 'openai';
import {
  getDefaultModel,
  getLlmApiKey,
  getLlmBaseUrl,
  getLlmChatUrlForModel,
  getLlmRequestTimeoutMs,
} from '@/app/lib/llm/config';
import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources/chat/completions';
import type { ChatCompletionMessage } from 'openai/resources/chat/completions';
import type { ClinicalReferenceItem, EvidenceRecord } from '@/app/lib/knowledge/phase5Types';
import { modeAnalytics } from '@/app/lib/domain/modeAnalytics';
import { resolveMemoryPreferences } from '@/app/lib/memory/preferences';
import {
  mapLlmErrorToUserMessage,
  runWithModelFallback,
} from '@/app/lib/llm/resilience';
import { beginTrackedRequest, isShuttingDown } from '@/app/lib/system/shutdownRegistry';
import { logger } from '@/app/lib/system/logger';
import { validateChatScope } from '@/app/lib/cases/scope';
import { prepareHistory } from '@/app/lib/llm/history';
import { parseInteractionMode } from '@/app/lib/domain/modeDefinitions';
import { ModelCallCancelledError } from '@/app/lib/llm/timeout';
import type { WorkflowEvent, WorkflowRunOptions } from '@/app/lib/strategy/workflows/events';
import {
  ContextTooSmallError,
  fitRequestToModel,
  getSmallestContext,
  tokenCounterFor,
} from '@/app/lib/llm/contextSize';
import { fitPromptToContext, type PromptBlock } from '@/app/lib/llm/promptFit';
import { CONTEXT_FRAME_TEXT, CONTEXT_NOTICE, placeContextMessage } from '@/app/lib/llm/contextMessage';
import { buildLessonBlock } from '@/app/lib/lessons/promptBlock';
import { lessonHasEligibleSources } from '@/app/lib/learning/lessonEligibility';
import { loadActiveLessons, loadLessonWeights } from '@/app/lib/lessons/read';
import { noteChatActivity } from '@/app/lib/learning/scheduler';
import { detectRedFlags } from '@/app/lib/clinical/decisionSupport';
import { decideRemote } from '@/app/lib/learning/researchTerms';
import { parseBody } from '@/app/lib/http/body';
import { llmRequest } from '@/app/lib/http/schemas';

const DEBUG_METRICS = process.env.DEBUG_METRICS === 'true';
const DEBUG_MEMORY = process.env.DEBUG_MEMORY === 'true' || DEBUG_METRICS;

function truncateText(value: string, maxLength = 520): string {
  const text = value.trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}...`;
}

function generateModeInteractionId(): string {
  return `mode_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const openai = new OpenAI({
  baseURL: getLlmBaseUrl(),
  apiKey: getLlmApiKey(),
  timeout: getLlmRequestTimeoutMs(),
  maxRetries: 0
});

/**
 * What to tell the reader when a request failed, and the status to use. Also records the failed outcome
 * when a strategy decision had been made. Used for JSON replies and for a stream's error event.
 */
async function describeFailure(
  error: unknown,
  strategyDecision: StrategyDecision | null,
  strategyStartTime: number
): Promise<{ message: string; status: number }> {
  // Log error outcome if strategy was used
  if (strategyDecision) {
    try {
      await strategyManager.logOutcome(strategyDecision.id, {
        decisionId: strategyDecision.id,
        responseTime: Date.now() - strategyStartTime,
        tokensUsed: 0,
        errorOccurred: true,
        retryCount: 0
      });
    } catch (logError) {
      console.warn('[Strategy] Error logging failed outcome:', logError);
    }
  }

  // R1-27: text that cannot fit the model is refused with its own message, not a generic failure.
  if (error instanceof ContextTooSmallError) {
    return { message: error.message, status: 413 };
  }

  const message = mapLlmErrorToUserMessage(error);
  const lower = message.toLowerCase();
  const status = lower.includes('temporarily unavailable') || lower.includes('all configured models')
    ? 503
    : 500;
  return { message, status };
}

export const runtime = 'nodejs'; // Required for SQLite/Chroma
export const maxDuration = 3600; // 60 minutes max for complex queries (local dev - Vercel limit is 300s, but we need more time for chain workflows)

export async function POST(req: NextRequest) {
  const auth = await requireUser(req, { roles: ['clinician'] });
  if (!auth.ok) return auth.response;
  noteChatActivity(); // the loop never starts while a chat is going on
  const completeRequest = beginTrackedRequest();
  // R1-29: Cancel. The client closing the connection aborts every model request this request opened.
  const abortController = new AbortController();
  req.signal.addEventListener('abort', () => abortController.abort(), { once: true });
  // A streamed reply finishes after POST returns; the request stays tracked until the stream ends.
  let completionDeferred = false;
  // Declare strategy variables outside try block for error handling
  let strategyDecision: StrategyDecision | null = null;
  let noStore = false;
  let redFlagBlock = '';
  let strategyStartTime = Date.now();
  // Declared outside the try block so error replies can carry it (R1-08).
  let currentConversationId: string | null = null;

  try {
    if (isShuttingDown()) {
      return NextResponse.json(
        { error: 'Service is shutting down. Please retry shortly.' },
        { status: 503 }
      );
    }

    // R02-M1: the body is checked before anything is saved, searched or sent to a model.
    const rawBody: unknown = await req.json().catch(() => null);
    const sentConversationId = (rawBody as { conversationId?: unknown } | null)?.conversationId;
    const checked = parseBody(rawBody, llmRequest, {
      conversationId: typeof sentConversationId === 'string' ? sentConversationId : null,
    });
    if (!checked.ok) return checked.response;
    const requestBody = checked.data;
    noStore = requestBody.noStore === true;
    // R1-29: the reply is streamed as events only when the client asks for it explicitly.
    const wantsEventStream = requestBody.stream === true;
    const {
      model: requestedModel = getDefaultModel(),
      messages,
      stream: requestedStream = true,
      enableTools: requestedEnableTools = false,
      conversationId = null,
      useMemory: requestedUseMemory = true,
      memoryPreferences,
      filePath, // Optional: file path for domain detection
      manualModeOverride: rawManualModeOverride, // Optional: user-selected mode, checked below against the modes the app defines
      caseId, // Optional: patient case ID for context injection
      researchMode = false, // Optional: enables remote evidence refresh (PubMed/Cochrane)
      researchApproved = false, // R1-51: the operator approved sending the medical terms of the question (once per session)
    } = requestBody;

    // R02-M3: the mode picks one of the app's own mode definitions. A value that is not one of them is
    // refused before anything is saved or sent to a model; before, it crashed the request with a 500.
    const parsedMode = parseInteractionMode(rawManualModeOverride);
    if (parsedMode === null) {
      return NextResponse.json(
        { error: 'Unknown mode.', conversationId: typeof conversationId === 'string' ? conversationId : null },
        { status: 400 }
      );
    }
    const manualModeOverride = parsedMode;

    // Initialize with requested values (may be overridden by strategy)
    let model: string = requestedModel;
    let stream = requestedStream;
    let enableTools = !noStore && requestedEnableTools;

    const memory = getMemoryManager();

    // Initialize memory system if not already initialized
    await memory.initialize();
    if (DEBUG_METRICS) {
      const depths = memory.getQueueDepths();
      console.log(`[Metrics] Memory queue depth: embeddings=${depths.embeddings} summaries=${depths.summaries}`);
    }
    // R02-M2: this request's memory settings. They are passed along and never stored.
    const memorySettings = resolveMemoryPreferences(getStorage(), noStore ? undefined : memoryPreferences);

    // R1-04: refuse a patient/conversation mismatch before anything is saved,
    // searched or sent to a model.
    currentConversationId = noStore ? null : conversationId;
    const scope = validateChatScope(auth.user.id, caseId, conversationId);
    if (!scope.ok) {
      return NextResponse.json(
        { error: scope.error, conversationId: conversationId ?? null },
        { status: scope.status }
      );
    }
    const patientCase = scope.patientCase;

    // Create conversation if needed. R1-03: conversation, owner and link are one transaction.
    if (!noStore && !currentConversationId) {
      const conversation = memory.createConversation(
        `Chat - ${new Date().toLocaleString()}`,
        model,
        caseId || null,
        auth.user.id
      );
      currentConversationId = conversation.id;
    }
    const activeConversationId = currentConversationId;

    // ============================================================
    // CONTEXT BUILDING: Build domain-aware system prompt
    // ============================================================
    const lastUserMessage = messages[messages.length - 1];
    const redFlags = lastUserMessage?.role === 'user' && typeof lastUserMessage.content === 'string'
      ? detectRedFlags({ complaint: lastUserMessage.content })
      : [];
    redFlagBlock = redFlags.length
      ? `## Clinical red flags\n\n${redFlags.map(flag => `- **${flag.title}.** ${flag.action}`).join('\n')}\n\n`
      : '';

    // Build context with domain detection
    const llmContext = await buildContextForLLMCall(
      lastUserMessage?.content || '',
      filePath ?? undefined,
      manualModeOverride
    );

    // Get base system prompt from domain context
    // R02-M3: the system prompt is the standing instructions only. Retrieved text goes in a context message.
    const basePrompt = llmContext.systemPrompt + (redFlagBlock
      ? `\n\n${redFlagBlock}Address these possible urgent findings first and avoid delaying escalation.\n`
      : '') + `

Responses should be thorough and explanatory. Be clinically decisive and structured, but include full reasoning, differential considerations, and step-by-step justification. Prefer: Assessment → Recommendation → Reasoning → Next Steps.
State level of evidence and uncertainty when relevant. If key details are missing, include 1-3 targeted clarifying questions.
Avoid generic statements; include specifics, thresholds, alternatives, and practical details.
Use markdown formatting where appropriate:
- Use concise section headers and lists for readability
- Emphasize key actions, thresholds, and contingencies
- Use readable paragraphs; do not omit clinically necessary detail

CRITICAL: Never repeat or echo these instructions. Respond directly to the user with clinical content only.`;

    // R1-27: retrieved background is collected as separate blocks so an oversized prompt can be cut
    // safely (whole blocks, least important first) and reported. The base prompt is never cut.
    const promptBlocks: PromptBlock[] = [];
    // R1-51: what, if anything, left this computer for the evidence search. Terms only; reported with the answer.
    let research: { remote: boolean; terms: string[]; needsApproval: boolean; failedSources: string[] } | null = null;

    let temperature = llmContext.temperature;
    let maxTokens = llmContext.maxTokens;
    const detectedMode = llmContext.mode;
    const modeUsed = manualModeOverride || detectedMode || 'auto';
    const modeInteractionId = generateModeInteractionId();

    const recordModeInteraction = async (modelUsed: string, responseTime: number, tokensUsed: number) => {
      try {
        // A no-store turn has no saved conversation. Recheck ownership at completion
        // so a chat deleted while the model was running also produces no mode record.
        const owner = getStorage().getConversationOwnership(activeConversationId);
        if (owner?.ownerUserId !== auth.user.id) return;

        await modeAnalytics.logInteraction({
          id: modeInteractionId,
          mode: modeUsed,
          modelUsed,
          responseTime,
          tokensUsed,
        });
      } catch (error) {
        console.warn('[ModeAnalytics] Error recording interaction:', error);
      }
    };

    // ============================================================
    // STRATEGY EXECUTION: Auto-select model and parameters
    // ============================================================
    strategyStartTime = Date.now();

    try {
      console.log('[Strategy] Executing combined workflow strategy');

      strategyDecision = await strategyManager.executeStrategy(
        'workflow',
        {
          userMessage: lastUserMessage?.content || '',
          conversationHistory: prepareHistory(messages, 10),
          manualModeOverride,
          manualModelOverride: requestedModel,
          conversationId: activeConversationId ?? undefined
        },
        { recordDecision: !noStore }
      );

      // Override with strategy decision
      model = strategyDecision.selectedModel;
      temperature = strategyDecision.temperature;
      maxTokens = strategyDecision.maxTokens;
      stream = !strategyDecision.modelChain?.enabled && !strategyDecision.ensembleConfig?.enabled
        ? requestedStream
        : false;
      // R02-M3: the user's Tools toggle gates tools; the strategy can only allow them, never force them on.
      enableTools = !noStore && requestedEnableTools && strategyDecision.enableTools;

      const strategyTime = Date.now() - strategyStartTime;
      console.log(`[Strategy] Decision made in ${strategyTime}ms:`, {
        model: strategyDecision.selectedModel,
        reasoning: strategyDecision.reasoning,
        confidence: strategyDecision.confidence,
        complexityScore: strategyDecision.complexityScore
      });
    } catch (error) {
      console.error('[Strategy] Error executing strategy:', error);
      // Continue with original values if strategy fails
    }

    // ============================================================
    // MEMORY AUGMENTATION: Retrieve past context
    // ============================================================
    const useMemory = !noStore && requestedUseMemory;
    // Augment prompt with memory if enabled and this is a user message
    if (useMemory && lastUserMessage?.role === 'user') {
      try {
        const augmented = await memory.augmentWithMemory(
          lastUserMessage.content,
          5,
          currentConversationId || undefined,
          auth.user.id,
          memorySettings
        );

        // Only include context if we found relevant memories
        if (augmented.retrieved_context.length > 0) {
          // Memory context goes after the domain-aware system prompt
          promptBlocks.push({ label: 'memory', text: memory.buildMemoryContextBlock(augmented, memorySettings), priority: 40 });

          // Log what was retrieved (for debugging)
          if (DEBUG_MEMORY) {
            console.log('[Memory] Retrieved context:');
            console.log(memory.formatContextForLogging(augmented));
          }
        }
      } catch (error) {
        console.warn('[Memory] Error augmenting prompt:', error);
        // Continue without memory augmentation
      }
    }

    // ============================================================
    // CASE CONTEXT INJECTION: Add patient case context
    // ============================================================
    let activeCaseConditionHint: string | undefined;
    if (caseId && patientCase) {
      const { getCaseManager } = await import('@/app/lib/cases');
      const caseManager = getCaseManager();
      const events = caseManager.listEvents(auth.user.id, caseId);

      // Build case context block
      let caseContext = `\n\n## Active Patient Case Context\n`;
      caseContext += `**Case:** ${patientCase.title}\n`;
      caseContext += `**Status:** ${patientCase.status}\n`;

      if (patientCase.demographics) {
        const demo = patientCase.demographics;
        const demoStr = [
          demo.age ? `Age: ${demo.age}` : null,
          demo.sex ? `Sex: ${demo.sex}` : null,
          demo.occupation ? `Occupation: ${demo.occupation}` : null,
        ].filter(Boolean).join(', ');
        if (demoStr) caseContext += `**Demographics:** ${demoStr}\n`;
      }

      if (patientCase.complaints) {
        caseContext += `**Chief Complaint:** ${patientCase.complaints}\n`;
      }

      if (patientCase.history) {
        caseContext += `**History:** ${patientCase.history}\n`;
      }

      if (patientCase.medications) {
        caseContext += `**Medications:** ${patientCase.medications}\n`;
      }

      if (patientCase.allergies) {
        caseContext += `**Allergies:** ${patientCase.allergies}\n`;
      }

      if (patientCase.tags.length > 0) {
        caseContext += `**Tags:** ${patientCase.tags.join(', ')}\n`;
        activeCaseConditionHint = patientCase.tags[0];
      }

      // Add timeline events
      if (events.length > 0) {
        caseContext += `\n**Timeline:**\n`;
        events.slice(-10).forEach(event => {
          const date = event.occurred_at || event.created_at;
          const formattedDate = new Date(date).toLocaleDateString();
          caseContext += `- ${formattedDate} [${event.event_type}]: ${event.summary || 'No summary'}\n`;
        });
      }

      caseContext += `\nUse this patient context to provide relevant, personalized responses. Reference the case details when applicable.`;
      if (!activeCaseConditionHint && patientCase.complaints) {
        activeCaseConditionHint = patientCase.complaints;
      }

      promptBlocks.push({ label: 'patient case', text: caseContext, priority: 100, required: true });
      console.log('[Case] Injected patient context');
    }

    // ============================================================
    // KNOWLEDGE CONTEXT INJECTION: Retrieve relevant clinical knowledge
    // ============================================================
    if (lastUserMessage?.role === 'user') {
      try {
        const { getKnowledgeManager } = await import('@/app/lib/knowledge');
        const { getClinicalKnowledgeBase } = await import('@/app/lib/knowledge/clinicalKnowledgeBase');
        const km = getKnowledgeManager();
        const clinicalKnowledge = getClinicalKnowledgeBase();
        const query = lastUserMessage.content;

        // Search knowledge base for relevant content
        const knowledgeResults = await km.search(auth.user.id, query, {
          limit: 3,
          condition: activeCaseConditionHint,
          lexicalOnly: noStore,
        });
        const shouldIncludeEvidence = detectedMode === 'evidence-brief' ||
          manualModeOverride === 'evidence-brief' ||
          Boolean(researchMode);

        let evidenceResults: EvidenceRecord[] = [];
        let referenceResults: ClinicalReferenceItem[] = [];

        if (shouldIncludeEvidence) {
          // R1-51 (D14): the question is cut down to medical terms and sent only after approval. Without approval, or if the check
          // cannot run, the search uses the local records only.
          const remote = researchMode && !noStore ? decideRemote(query, researchApproved === true) : null;
          if (remote) research = { remote: remote.send, terms: remote.terms, needsApproval: remote.needsApproval, failedSources: [] };
          evidenceResults = await clinicalKnowledge.searchEvidence(query, {
            limit: researchMode ? 6 : 4,
            includeRemote: Boolean(remote?.send),
            remoteQuery: remote?.remoteQuery,
            onRemoteFailure: source => research?.failedSources.push(source),
            minEvidenceLevel: 'level-4'
          });
        }

        // Keep treatment-oriented reference snippets available to the model.
        referenceResults = clinicalKnowledge.searchReferenceItems(query, { limit: 4 });

        if (knowledgeResults.length > 0) {
          let knowledgeContext = `\n\n## Clinical Knowledge Context\n`;
          knowledgeContext += `The following relevant clinical knowledge may inform your response:\n\n`;

          for (const result of knowledgeResults) {
            const doc = result.document;
            const chunk = result.chunk;
            const score = result.similarity.toFixed(2);

            knowledgeContext += `**${doc.title}**`;
            if (doc.subspecialty) {
              knowledgeContext += ` (${doc.subspecialty})`;
            }
            knowledgeContext += ` [relevance: ${score}]\n`;
            knowledgeContext += `${chunk.content}\n\n`;
          }

          knowledgeContext += `Use this knowledge to provide evidence-based recommendations when applicable.`;
          promptBlocks.push({ label: 'knowledge', text: knowledgeContext, priority: 30 });
          console.log(`[Knowledge] Injected ${knowledgeResults.length} relevant knowledge chunks`);
        }

        if (evidenceResults.length > 0) {
          let evidenceContext = `\n\n## Evidence Snapshot\n`;
          evidenceContext += `For major treatment recommendations, cite supporting evidence IDs (e.g., [EV1], [EV2]).\n\n`;

          evidenceResults.forEach((item, index) => {
            const evidenceId = `EV${index + 1}`;
            const level = item.evidence_level || 'ungraded';
            const date = item.publication_date ? new Date(item.publication_date).toLocaleDateString() : 'date n/a';
            const abstractSnippet = item.abstract_text ? truncateText(item.abstract_text, 340) : 'No abstract available.';
            evidenceContext += `[${evidenceId}] ${item.title}\n`;
            evidenceContext += `- Level: ${level} | Study: ${item.study_type || 'unspecified'} | Score: ${item.evidence_score.toFixed(2)}\n`;
            evidenceContext += `- Journal/Date: ${item.journal || 'Unknown journal'} (${date})\n`;
            evidenceContext += `- Source: ${item.source_key}${item.url ? ` | URL: ${item.url}` : ''}\n`;
            evidenceContext += `- Abstract: ${abstractSnippet}\n\n`;
          });

          evidenceContext += `When evidence is mixed, state disagreement explicitly and still provide a best-supported recommendation.`;
          promptBlocks.push({ label: 'evidence', text: evidenceContext, priority: 20 });
          console.log(`[Knowledge] Injected ${evidenceResults.length} evidence records`);
        }

        if (referenceResults.length > 0) {
          let referenceContext = `\n\n## Drug, Device, and Procedure Reference Snapshot\n`;
          referenceResults.forEach((item, index) => {
            const refId = `REF${index + 1}`;
            referenceContext += `[${refId}] (${item.category}) ${item.name}\n`;
            referenceContext += `- Summary: ${truncateText(item.summary, 240)}\n`;
            if (item.indications) {
              referenceContext += `- Indications: ${truncateText(item.indications, 200)}\n`;
            }
            if (item.contraindications) {
              referenceContext += `- Contraindications: ${truncateText(item.contraindications, 200)}\n`;
            }
            referenceContext += '\n';
          });

          referenceContext += `Use these references to ground implant, medication, injection, and DME/bracing recommendations.`;
          promptBlocks.push({ label: 'references', text: referenceContext, priority: 10 });
          console.log(`[Knowledge] Injected ${referenceResults.length} clinical reference items`);
        }
      } catch (error) {
        console.warn('[Knowledge] Error searching knowledge base:', error);
        // Continue without knowledge context
      }
    }

    // ============================================================
    // PREPARE MESSAGES FOR LLM
    // ============================================================
    // R1-27: the prompt and the reply must fit inside the smallest context size among the models
    // this request calls. Cut retrieved text first, then older turns; refuse if it still cannot fit.
    const callModels = strategyDecision && (strategyDecision.modelChain?.enabled || strategyDecision.ensembleConfig?.enabled)
      ? [
          ...(strategyDecision.ensembleConfig?.enabled ? strategyDecision.ensembleConfig.models : []),
          ...(strategyDecision.modelChain?.enabled ? strategyDecision.modelChain.steps.map(step => step.model) : []),
        ]
      : [model];
    const requestContext = await getSmallestContext(callModels);
    // R1-46: approved lessons go in as a labeled block of the retrieved context, never the system prompt. The answer records which.
    const lessonBlock = buildLessonBlock(loadActiveLessons(auth.user.id, lessonHasEligibleSources), lastUserMessage?.content || '', requestContext?.tokens ?? null, loadLessonWeights());
    if (lessonBlock.ids.length > 0) promptBlocks.push({ label: 'lessons', text: lessonBlock.text, priority: 50 });
    let lessonsUsed: string[] = lessonBlock.ids;
    let history = prepareHistory<ChatCompletionMessageParam>(messages, 10); // last 10 messages, starting at a user message, alternating
    let contextNote: string | null = null;
    let contextText = '';
    if (requestContext && requestContext.tokens !== null) {
      const fitted = await fitPromptToContext({
        countTokens: tokenCounterFor(requestContext.model),
        model: requestContext.model,
        contextTokens: requestContext.tokens,
        basePrompt,
        blocks: promptBlocks,
        contextFrameText: CONTEXT_FRAME_TEXT,
        history,
        requestedMaxTokens: maxTokens,
      });
      contextText = fitted.contextText;
      history = fitted.history;
      contextNote = fitted.note;
      if (fitted.droppedBlocks.includes('lessons')) lessonsUsed = []; // cut to fit: not used
      if (fitted.note) {
        logger.warn('Prompt cut to fit the model context', {
          model: requestContext.model,
          contextTokens: requestContext.tokens,
          droppedBlocks: fitted.droppedBlocks,
          droppedTurns: fitted.droppedTurns,
          promptTokens: fitted.promptTokens,
        }, 'llm-route');
      }
    } else {
      contextText = promptBlocks.map(block => block.text).join('');
    }

    // R02-M3: retrieved text is a delimited message in front of the newest question, not system text.
    const hasContext = contextText.trim().length > 0;
    const enhancedMessages: ChatCompletionMessageParam[] = [
      {
        role: 'system' as const,
        content: hasContext ? basePrompt + CONTEXT_NOTICE : basePrompt,
      },
      ...placeContextMessage(history, contextText),
    ];

    // ============================================================
    // SAVE USER MESSAGE TO MEMORY
    // ============================================================
    if (activeConversationId && lastUserMessage?.role === 'user') {
      try {
        await memory.saveMessage(
          activeConversationId,
          'user',
          lastUserMessage.content,
          undefined,
          memorySettings
        );
      } catch (error) {
        console.warn('[Memory] Error saving user message:', error);
      }
    }

    // ============================================================
    // WORKFLOW ORCHESTRATOR: Check for multi-model workflows
    // ============================================================
    const isWorkflow = Boolean(
      strategyDecision && (strategyDecision.modelChain?.enabled || strategyDecision.ensembleConfig?.enabled)
    );

    // Runs the workflow, saves the answer and records the outcome. Returns the reply as data so it
    // can be sent as one JSON reply or as the last event of a stream (R1-29).
    const runWorkflow = async (run: WorkflowRunOptions): Promise<Record<string, unknown>> => {
      if (!strategyDecision) throw new Error('No workflow configured in decision');
      {
        console.log('[Workflow] Executing multi-model workflow');

        const { MultiModelOrchestrator } = await import('@/app/lib/strategy/orchestrator');
        const workflowStart = Date.now();
        const workflowResult = await MultiModelOrchestrator.executeWorkflow(
          strategyDecision,
          enhancedMessages,
          lastUserMessage?.content || '',
          run
        );
        const responseTime = Date.now() - strategyStartTime;
        if (DEBUG_METRICS) {
          console.log(`[Metrics] Workflow latency: ${Date.now() - workflowStart}ms`);
        }

        // Log workflow outcome. A logging failure must never discard a finished
        // answer or start a second model call (R1-13).
        if (!noStore && strategyDecision.id) {
          try {
            await strategyManager.logOutcome(strategyDecision.id, {
              decisionId: strategyDecision.id,
              responseTime,
              tokensUsed: workflowResult.tokensUsed,
              errorOccurred: false,
              retryCount: 0,
              userFeedback: undefined
            });
          } catch (outcomeError) {
            console.warn('[Strategy] Error logging workflow outcome:', outcomeError);
          }
        }

        // Notes for the reader: failed steps are named, never shown as an answer (R1-12).
        const failedSteps = 'chain' in workflowResult.workflowMetadata
          ? workflowResult.workflowMetadata.chain.failedSteps
          : 'failedSteps' in workflowResult.workflowMetadata
            ? workflowResult.workflowMetadata.failedSteps
            : [];
        let answerText = redFlagBlock + workflowResult.response;
        if (failedSteps.length > 0) {
          answerText += `\n\n> Note: some checks did not run (${failedSteps.map(step => step.role).join(', ')}).`;
        }

        // R1-13/R1-14: a failed save must not discard the answer or trigger a second
        // model call. The answering model is saved, not the requested one.
        const answeringModel = workflowResult.answeringModel || strategyDecision.selectedModel;
        let saveWarning: string | undefined;
        if (activeConversationId) {
          try {
            await memory.saveMessage(activeConversationId, 'assistant', answerText, {
              model_used: answeringModel,
            }, memorySettings);
          } catch (saveError) {
            logger.warn('Workflow answer could not be saved', {
              conversationId: currentConversationId,
              error: saveError instanceof Error ? saveError.message : String(saveError),
            }, 'llm-route');
            saveWarning = 'This answer could not be saved to the conversation history.';
          }
        }

        await recordModeInteraction(answeringModel, responseTime, workflowResult.tokensUsed);

        return {
          content: answerText,
          conversationId: currentConversationId,
          model: answeringModel,
          strategy: strategyDecision.strategyName,
          saveWarning,
          contextNote,
          lessonsUsed,
          research,
          redFlags,
          workflowMetadata: workflowResult.workflowMetadata,
          decisionId: noStore ? undefined : strategyDecision.id,
          modeInteractionId: noStore ? undefined : modeInteractionId,
          metadata: {
            detectedTheme: strategyDecision.metadata?.detectedTheme,
            complexityScore: strategyDecision.complexityScore,
            temperature: temperature,
            maxTokens: maxTokens
          },
          modeUsed,
        };
      }
    };


    // ============================================================
    // HANDLE NON-STREAMING RESPONSE (using OpenAI SDK)
    // Returns the reply as data: sent as JSON, or as the last event of a stream (R1-29).
    // ============================================================
    const runSingleModel = async (): Promise<Record<string, unknown>> => {
    // Use OpenAI SDK for non-streaming with proper types
    const llmRequestStart = Date.now();
    const completionResult = await runWithModelFallback(
      model,
      async (candidateModel) => {
        const fit = await fitRequestToModel(candidateModel, enhancedMessages, maxTokens);
        return openai.chat.completions.create({
          model: candidateModel,
          messages: enhancedMessages,
          temperature: temperature,
          top_p: 0.85,
          max_tokens: fit.maxTokens,
          stream: false,
          tools: enableTools ? getTools() : undefined,
          tool_choice: enableTools ? 'auto' : undefined,
        }, { signal: abortController.signal });
      }
    );
    if (completionResult.model !== model) {
      logger.warn('Non-streaming fallback model selected', {
        requestedModel: model,
        selectedModel: completionResult.model,
      }, 'llm-route');
      model = completionResult.model;
    }

    let currentCompletion = completionResult.result;
    let allMessages = enhancedMessages;

    // Tool looping with OpenAI SDK
    if (enableTools) {
      let loopCount = 0;
      const maxLoops = 5;

      while (true) {
        const message = currentCompletion.choices[0].message;

        // Check for proper tool_calls format
        if (message.tool_calls?.length) {
          loopCount++;
          if (loopCount > maxLoops) {
            throw new Error('Max tool loop iterations reached');
          }

          const toolCalls = message.tool_calls.filter(
            (tc): tc is ChatCompletionMessageFunctionToolCall =>
              tc.type === 'function'
          );
          allMessages.push(message as ChatCompletionMessageParam);
          allMessages = await executeTools(toolCalls, allMessages);

          // Make another call with the updated messages
          const retryCompletion = await runWithModelFallback(
            model,
            async (candidateModel) => {
              const fit = await fitRequestToModel(candidateModel, allMessages, maxTokens);
              return openai.chat.completions.create({
                model: candidateModel,
                messages: allMessages,
                max_tokens: fit.maxTokens,
                stream: false,
              }, { signal: abortController.signal });
            }
          );
          model = retryCompletion.model;
          currentCompletion = retryCompletion.result;
          continue;
        }

        // WORKAROUND: Some local servers return tool calls as text content
        // Try to parse content as a tool call
        if (message.content && typeof message.content === 'string') {
          const content = message.content.trim();

          // Check if content looks like a tool call JSON
          if ((content.startsWith('{') && content.includes('"name"')) ||
              (content.startsWith('```json') && content.includes('"name"'))) {
            try {
              // Extract JSON from code blocks if present
              let jsonStr = content;
              if (content.startsWith('```')) {
                const match = content.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/);
                if (match) jsonStr = match[1];
              }

              const toolCall = JSON.parse(jsonStr);

              if (toolCall.name && toolCall.arguments) {
                loopCount++;
                if (loopCount > maxLoops) {
                  throw new Error('Max tool loop iterations reached');
                }

                console.log('[Tool Workaround] Detected tool call in content:', toolCall.name);

                // Convert to proper tool_calls format
                const syntheticToolCall: ChatCompletionMessageFunctionToolCall = {
                  id: `call_${Date.now()}`,
                  type: 'function' as const,
                  function: {
                    name: toolCall.name,
                    arguments: JSON.stringify(toolCall.arguments)
                  }
                };

                // Add assistant message without the tool call content
                allMessages.push({
                  role: 'assistant',
                  content: null,
                  tool_calls: [syntheticToolCall]
                });

                // Execute the tool
                allMessages = await executeTools([syntheticToolCall], allMessages);

                // Make another call with the updated messages
                const retryCompletion = await runWithModelFallback(
                  model,
                  async (candidateModel) => {
                    const fit = await fitRequestToModel(candidateModel, allMessages, maxTokens);
                    return openai.chat.completions.create({
                      model: candidateModel,
                      messages: allMessages,
                      max_tokens: fit.maxTokens,
                      stream: false,
                    }, { signal: abortController.signal });
                  }
                );
                model = retryCompletion.model;
                currentCompletion = retryCompletion.result;
                continue;
              }
            } catch (e) {
              // Not a valid tool call JSON, treat as normal content
              console.log('[Tool Workaround] Content is not a valid tool call:', e);
            }
          }
        }

        // No tool calls found, exit loop
        break;
      }
    }

    const nonStreamingResponseTime = Date.now() - strategyStartTime;
    const assistantMessage = redFlagBlock + (currentCompletion.choices[0].message.content || '');
    if (DEBUG_METRICS) {
      console.log(`[Metrics] LLM latency: ${Date.now() - llmRequestStart}ms`);
    }

    // ============================================================
    // SAVE ASSISTANT RESPONSE TO MEMORY (non-streaming)
    // ============================================================
    if (activeConversationId) {
      try {
        await memory.saveMessage(
          activeConversationId,
          'assistant',
          assistantMessage,
          { model_used: model },
          memorySettings
        );
      } catch (error) {
        console.warn('[Memory] Error saving assistant message:', error);
      }
    }

    const nonStreamingTokensUsed = currentCompletion.usage?.total_tokens || Math.max(1, Math.ceil(assistantMessage.length / 4));

    // ============================================================
    // LOG STRATEGY OUTCOME (non-streaming)
    // ============================================================
    if (!noStore && strategyDecision) {
      try {
        await strategyManager.logOutcome(strategyDecision.id, {
          decisionId: strategyDecision.id,
          responseTime: nonStreamingResponseTime,
          tokensUsed: nonStreamingTokensUsed,
          errorOccurred: false,
          retryCount: 0
        });
        console.log(`[Strategy] Outcome logged for decision ${strategyDecision.id}`);
      } catch (error) {
        console.warn('[Strategy] Error logging outcome:', error);
      }
    }

    await recordModeInteraction(model, nonStreamingResponseTime, nonStreamingTokensUsed);

    // Return response with conversation ID, auto-selected model, decision ID, and learning metadata
    type LlmResponsePayload = ChatCompletionMessage & {
      conversationId: string | null;
      autoSelectedModel: string;
      redFlags: typeof redFlags;
      decisionId?: string;
      modeInteractionId?: string;
      contextNote?: string | null;
      lessonsUsed?: string[];
      research?: { remote: boolean; terms: string[]; needsApproval: boolean; failedSources: string[] } | null;
      metadata?: {
        detectedTheme?: string;
        complexityScore: number;
        temperature: number;
        maxTokens: number;
      };
      modeUsed?: string;
    };

    const responsePayload: LlmResponsePayload = {
      ...currentCompletion.choices[0].message,
      content: assistantMessage,
      redFlags,
      conversationId: currentConversationId,
      autoSelectedModel: model,
      decisionId: noStore ? undefined : strategyDecision?.id,
      modeInteractionId: noStore ? undefined : modeInteractionId,
      contextNote,
      lessonsUsed,
      research,
      metadata: strategyDecision ? {
        detectedTheme: strategyDecision.metadata?.detectedTheme as string | undefined,
        complexityScore: strategyDecision.complexityScore,
        temperature: temperature,
        maxTokens: maxTokens
      } : undefined,
      modeUsed
    };
    return responsePayload as unknown as Record<string, unknown>;
    };

    // ============================================================
    // WORKFLOW DISPATCH
    // ============================================================
    if (isWorkflow && wantsEventStream) {
      // R1-29 (D8): progress and text are sent as events while the workflow runs. The last event
      // carries the finished answer, which is exactly what was saved.
      completionDeferred = true;
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          async start(controller) {
            const send = (event: Record<string, unknown>) => {
              try {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
              } catch {
                // the reader has gone
              }
            };
            try {
              send({
                type: 'metadata',
                decisionId: noStore ? undefined : strategyDecision?.id,
                modeInteractionId: noStore ? undefined : modeInteractionId,
                modeUsed,
                conversationId: currentConversationId,
                theme: strategyDecision?.metadata?.detectedTheme,
                complexity: strategyDecision?.complexityScore,
                temperature,
                maxTokens,
                modelUsed: strategyDecision?.selectedModel,
                contextNote,
                lessonsUsed,
                research,
              });

              if (redFlagBlock) send({ type: 'text', delta: redFlagBlock });
              let payload: Record<string, unknown>;
              try {
                payload = await runWorkflow({
                  signal: abortController.signal,
                  streamText: true,
                  onEvent: (event: WorkflowEvent) => send(event),
                });
              } catch (error) {
                if (abortController.signal.aborted || error instanceof ModelCallCancelledError) {
                  // Cancel: the model requests are already stopped and no answer is saved.
                  send({ type: 'cancelled', conversationId: currentConversationId });
                  return;
                }
                console.error('[Workflow] Error executing workflow:', error);
                send({ type: 'progress', phase: 'single-model fallback', model, status: 'started' });
                payload = await runSingleModel();
              }
              send({ type: 'final', ...payload });
            } catch (error) {
              if (abortController.signal.aborted) {
                send({ type: 'cancelled', conversationId: currentConversationId });
              } else {
                const failure = await describeFailure(error, noStore ? null : strategyDecision, strategyStartTime);
                send({ type: 'error', error: failure.message, redFlagBlock, status: failure.status, conversationId: currentConversationId });
              }
            } finally {
              try {
                controller.close();
              } catch {
                // already closed
              }
              completeRequest();
            }
          },
          cancel() {
            abortController.abort();
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } }
      );
    }

    if (isWorkflow) {
      try {
        return NextResponse.json(await runWorkflow({ signal: abortController.signal }));
      } catch (error) {
        if (abortController.signal.aborted || error instanceof ModelCallCancelledError) {
          return NextResponse.json({ error: 'The request was cancelled.', conversationId: currentConversationId }, { status: 499 });
        }
        console.error('[Workflow] Error executing workflow:', error);
        // Fall through to normal single-model execution
      }
    }

    // ============================================================
    // CALL LLM
    // ============================================================

    // For streaming: use fetch for manual control
    if (stream && !enableTools) {
      const llmRequestStart = Date.now();
      const baseBody: {
        messages: ChatCompletionMessageParam[];
        temperature: number;
        top_p: number;
        max_tokens: number;
        stream: boolean;
        tools?: ReturnType<typeof getTools>;
        tool_choice?: 'auto';
      } = {
        messages: enhancedMessages,
        temperature: temperature,
        top_p: 0.85,
        max_tokens: maxTokens,
        stream: true,
      };

      if (enableTools) {
        const tools = getTools();
        baseBody.tools = tools;
        baseBody.tool_choice = 'auto';
      }

      const { model: selectedModel, result: response } = await runWithModelFallback(
        model,
        async (candidateModel) => {
          // R1-27: the reply limit is lowered to what is left after the prompt, and logged.
          const fit = await fitRequestToModel(candidateModel, enhancedMessages, maxTokens);
          const body = { ...baseBody, model: candidateModel, max_tokens: fit.maxTokens };
          const url = getLlmChatUrlForModel(candidateModel);

          // Undici is configured globally in instrumentation.ts with bounded timeouts
          const timeoutMs = getLlmRequestTimeoutMs();
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
          abortController.signal.addEventListener('abort', () => controller.abort(), { once: true });

          try {
            const candidateResponse = await fetch(url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Connection': 'keep-alive'
              },
              body: JSON.stringify(body),
              signal: controller.signal
            });

            if (!candidateResponse.ok) {
              const error = await candidateResponse.text();
              throw new Error(`LLM server error: ${candidateResponse.status} - ${error}`);
            }

            return candidateResponse;
          } finally {
            clearTimeout(timeoutId);
          }
        }
      );

      if (selectedModel !== model) {
        logger.warn('Streaming fallback model selected', {
          requestedModel: model,
          selectedModel,
        }, 'llm-route');
        model = selectedModel;
      }

    // ============================================================
    // HANDLE STREAMING RESPONSE
    // ============================================================
      // For streaming, collect the response and save to memory after
      let fullContent = '';

      return new Response(
        new ReadableStream({
          async start(controller) {
            try {
              const reader = response.body?.getReader();
              if (!reader) throw new Error('No response body');

              // Send metadata first for frontend feedback tracking
              const metadataChunk = {
                type: 'metadata',
                decisionId: noStore ? undefined : strategyDecision?.id,
                modeInteractionId: noStore ? undefined : modeInteractionId,
                modeUsed,
                conversationId: currentConversationId,
                theme: strategyDecision?.metadata?.detectedTheme,
                complexity: strategyDecision?.complexityScore,
                temperature: temperature,
                maxTokens: maxTokens,
                modelUsed: model,
                contextNote,
                lessonsUsed,
                research
              };
              controller.enqueue(
                new TextEncoder().encode(`data: ${JSON.stringify(metadataChunk)}\n\n`)
              );

              if (redFlagBlock) {
                fullContent = redFlagBlock;
                const alert = { choices: [{ delta: { content: redFlagBlock } }] };
                controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(alert)}\n\n`));
              }

              const decoder = new TextDecoder();
              let buffer = '';

              while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                const text = decoder.decode(value, { stream: true });
                const lines = (buffer + text).split('\n');
                buffer = lines.pop() || '';

                for (const line of lines) {
                  if (line.startsWith('data: ')) {
                    try {
                      const json = JSON.parse(line.slice(6));
                      const content = json.choices[0]?.delta?.content || '';
                      if (content) {
                        fullContent += content;
                        controller.enqueue(new TextEncoder().encode(line + '\n'));
                      }
                    } catch {
                      // Invalid JSON, skip
                    }
                  }
                }
              }

              // Handle any remaining buffered line
              const finalLine = buffer.trim();
              if (finalLine.startsWith('data: ')) {
                try {
                  const json = JSON.parse(finalLine.slice(6));
                  const content = json.choices[0]?.delta?.content || '';
                  if (content) {
                    fullContent += content;
                    controller.enqueue(new TextEncoder().encode(finalLine + '\n'));
                  }
                } catch {
                  // Invalid JSON, skip
                }
              }

              // ============================================================
              // SAVE ASSISTANT RESPONSE TO MEMORY (after streaming)
              // ============================================================
              const responseTime = Date.now() - strategyStartTime;
              if (activeConversationId && fullContent) {
                try {
                  await memory.saveMessage(
                    activeConversationId,
                    'assistant',
                    fullContent,
                    { model_used: model },
                    memorySettings
                  );
                } catch (error) {
                  console.warn('[Memory] Error saving assistant message:', error);
                }
              }

              // ============================================================
              // LOG STRATEGY OUTCOME (streaming)
              // ============================================================
              if (!noStore && strategyDecision) {
                try {
                  await strategyManager.logOutcome(strategyDecision.id, {
                    decisionId: strategyDecision.id,
                    responseTime,
                    tokensUsed: fullContent.length / 4, // Rough estimate
                    errorOccurred: false,
                    retryCount: 0
                  });
                  console.log(`[Strategy] Outcome logged for decision ${strategyDecision.id}`);
                } catch (error) {
                  console.warn('[Strategy] Error logging outcome:', error);
                }
              }

              await recordModeInteraction(model, responseTime, Math.max(1, Math.ceil(fullContent.length / 4)));

              if (DEBUG_METRICS) {
                console.log(`[Metrics] LLM streaming latency: ${Date.now() - llmRequestStart}ms`);
              }

              controller.close();
            } catch (error) {
              console.error('[Stream] Error:', error);
              if (redFlagBlock) {
                const failure = await describeFailure(error, noStore ? null : strategyDecision, strategyStartTime);
                const alert = { type: 'error', error: failure.message, redFlagBlock, conversationId: currentConversationId };
                controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(alert)}\n\n`));
                controller.close();
              } else {
                controller.error(error);
              }
            }
          },
          cancel() {
            abortController.abort();
          },
        }),
        {
          headers: { 'Content-Type': 'text/event-stream' },
        }
      );
    }

    // Single-model answer as one JSON reply (also the fallback when a workflow fails).
    return NextResponse.json(await runSingleModel());
  } catch (error: unknown) {
    console.error('[LLM API] Error:', error);
    const failure = await describeFailure(error, noStore ? null : strategyDecision, strategyStartTime);
    return NextResponse.json(
      { error: failure.message, redFlagBlock, conversationId: currentConversationId },
      { status: failure.status }
    );
  } finally {
    if (!completionDeferred) completeRequest();
  }
}
