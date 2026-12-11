// app/lib/memory/index.ts
// Memory system main export - MemoryManager orchestrates storage and RAG

import { SQLiteStorage } from './storage/sqlite';
import {
  getStorage as getSharedStorage,
  initializeStorage as initializeSharedStorage,
  closeStorage as closeSharedStorage,
} from './storage';
import { RAGManager, profileEmbeddingId } from './rag';
import { extractCodeIdentifiers } from './rag/rerank';
import {
  Conversation,
  Message,
  AugmentedPrompt,
  ConversationSummary,
  UserProfile,
  SummaryHealthSnapshot,
  SummaryEventRecord,
} from './schemas';
import { getMemoryConfig } from './config';
import { getDefaultModel, getLlmChatUrl } from '@/app/lib/llm/config';
import { createHash } from 'crypto';
import { fetchWithTimeoutAndRetry } from './fetch';
import { ContextTooSmallError, fitRequestToModel } from '@/app/lib/llm/contextSize';
import { memoryDebug } from './debug';

/** R1-53: profile consent is kept per user. */
function profileConsentKey(userId: string): string {
  return `memory_profile_consent:${userId}`;
}
import { recordMemoryFailure, recordMemorySuccess } from './ops';
import { resolveMemoryPreferences, type MemoryRuntimePreferences } from './preferences';

type SummaryCircuitState = {
  consecutiveFailures: number;
  openUntilMs: number;
};

const SUMMARY_NO_CONSENT_REASON = 'Summary skipped: memory profile consent not granted';
const SUMMARY_MAX_TOKENS = 300;

/**
 * R02-M4: the summary request has to fit the model like any other. The oldest messages are
 * left out until it does; a single message that cannot fit fails the summary.
 */
async function fitSummaryRequest(model: string, recentMessages: Message[]) {
  for (let first = 0; ; first += 1) {
    const conversation = recentMessages
      .slice(first)
      .map(msg => `${msg.role.toUpperCase()}: ${msg.content}`)
      .join('\n\n');
    const messages = [
      {
        role: 'system' as const,
        content: 'You are OrthoAI. Produce a concise research summary with key topics, evidence, and hypotheses.',
      },
      {
        role: 'user' as const,
        content: `Please provide a concise summary of this conversation focusing on:
1. Key clinical or research topics discussed
2. Evidence or studies referenced (if any)
3. Hypotheses, mechanisms, or study design ideas worth tracking

Conversation:
${conversation}

Summary (2-3 sentences):`,
      },
    ];
    try {
      const { maxTokens } = await fitRequestToModel(model, messages, SUMMARY_MAX_TOKENS);
      return { messages, maxTokens };
    } catch (error) {
      if (!(error instanceof ContextTooSmallError) || first >= recentMessages.length - 1) throw error;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Chroma writes and cleanup for the same copy must finish in order. The SQLite
// outbox still survives a process exit while an operation is waiting here.
const copyOperations = new Map<string, Promise<unknown>>();
function withCopyOperation<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = copyOperations.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  copyOperations.set(key, next);
  return next.finally(() => {
    if (copyOperations.get(key) === next) copyOperations.delete(key);
  });
}

class TaskQueue {
  private queue: Array<() => Promise<void>> = [];
  private active = 0;
  private concurrency: number;

  constructor(concurrency: number) {
    this.concurrency = Math.max(1, concurrency);
  }

  enqueue(task: () => Promise<void>): void {
    this.queue.push(task);
    this.runNext();
  }

  getDepth(): number {
    return this.queue.length;
  }

  getActiveCount(): number {
    return this.active;
  }

  private runNext(): void {
    if (this.active >= this.concurrency) return;
    const task = this.queue.shift();
    if (!task) return;
    this.active += 1;
    task()
      .catch(() => {})
      .finally(() => {
        this.active -= 1;
        this.runNext();
      });
  }
}

/**
 * Get or create SQLite storage instance (singleton)
 * Ensures only one database connection across the app
 */
export function getStorage(): SQLiteStorage {
  return getSharedStorage();
}

/**
 * Initialize storage (call once at app startup)
 */
export async function initializeStorage(): Promise<void> {
  await initializeSharedStorage();
}

/**
 * Close storage connection
 */
export function closeStorage(): void {
  closeSharedStorage();
}

/**
 * MemoryManager - High-level API for memory operations
 * Combines SQLite storage with RAG retrieval
 */
export class MemoryManager {
  private storage: SQLiteStorage;
  private rag: RAGManager;
  private initialized: boolean = false;
  private embeddingQueue = new TaskQueue(2);
  private summaryQueue = new TaskQueue(1);
  private queuedSummaryConversations = new Set<string>();
  private summaryDroppedJobs = 0;
  private summaryCircuit: SummaryCircuitState = {
    consecutiveFailures: 0,
    openUntilMs: 0,
  };

  constructor() {
    this.storage = getStorage();
    this.rag = new RAGManager();
  }

  /**
   * Initialize the memory system
   * Call once at startup
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      await this.storage.initialize();
      await this.rag.initialize();
      this.initialized = true;
      memoryDebug('[MemoryManager] Memory system initialized');
      await this.retryPendingDeletions().catch(error => {
        console.warn('[MemoryManager] Could not retry pending deletions:', error);
      });
    } catch (error) {
      console.error('[MemoryManager] Error initializing:', error);
      // Don't throw - allow graceful degradation
    }
  }

  /**
   * Create a new conversation
   */
  createConversation(title: string, model: string | undefined, ownerCaseId: string | null, ownerUserId: string): Conversation {
    // Conversation, owner and case link are saved in one transaction (R1-03).
    return this.storage.createConversationForOwner(
      {
        id: this.generateId('conv'),
        title,
        model_used: model,
        total_tokens: 0,
        tags: [],
      },
      ownerCaseId ?? null,
      ownerUserId
    );
  }

  /**
   * Save a message to storage and process for RAG
   */
  async saveMessage(
    conversationId: string,
    role: 'user' | 'assistant' | 'system',
    content: string,
    metadata?: {
      model_used?: string;
      tokens_used?: number;
      temperature?: number;
    },
    preferences: MemoryRuntimePreferences = resolveMemoryPreferences(this.storage)
  ): Promise<Message> {
    const codeIdentifiers = extractCodeIdentifiers(content);
    const message = this.storage.saveMessage({
      id: this.generateId('msg'),
      conversation_id: conversationId,
      role,
      content,
      tokens_used: metadata?.tokens_used,
      model_used: metadata?.model_used,
      temperature: metadata?.temperature,
      code_identifiers: Array.from(codeIdentifiers),
    });

    // Track embedding status (pending) for this message
    try {
      this.storage.saveEmbeddingMetadata({
        id: `emb_${message.id}`,
        message_id: message.id,
        conversation_id: message.conversation_id,
        embedding_status: 'pending'
      });
    } catch (error) {
      console.warn('[MemoryManager] Error saving embedding metadata:', error);
    }

    // Process message for RAG (async, don't await)
    this.embeddingQueue.enqueue(async () => {
      try {
        await withCopyOperation(`conversation:${conversationId}`, async () => {
          const owner = this.storage.getConversationOwnership(conversationId);
          if (owner && !owner.excludedFromSearch) await this.rag.processMessageForRAG(message, preferences);
        });
      } catch (error) {
        recordMemoryFailure('embedding', 'MemoryManager.saveMessage.embeddingQueue', error);
        console.warn('[MemoryManager] Error processing message for RAG:', error);
      }
    });

    // Phase 2: Auto-generate conversation summary after N assistant messages
    if (role === 'assistant') {
      const freq = preferences.rag_summary_frequency;

      if (freq > 0) {
        const count = this.getConversationMessageCount(conversationId, 'assistant');

        if (count % freq === 0) {
          this.scheduleSummaryGeneration(conversationId);
        }
      }
    }

    return message;
  }

  private scheduleSummaryGeneration(conversationId: string): void {
    const config = getMemoryConfig();

    if (!this.isConsentGrantedForConversation(conversationId)) {
      this.storage.recordSummaryState(conversationId, 'skipped_no_consent', {
        errorMessage: SUMMARY_NO_CONSENT_REASON,
        metadata: { phase: 'enqueue' },
      });
      return;
    }

    if (this.isSummaryCircuitOpen()) {
      this.summaryDroppedJobs += 1;
      this.storage.recordSummaryState(conversationId, 'failed', {
        errorMessage: 'Summary circuit breaker open',
        countAsFailure: false,
        metadata: {
          phase: 'enqueue',
          reason: 'circuit_open',
          open_until: new Date(this.summaryCircuit.openUntilMs).toISOString(),
        },
      });
      return;
    }

    const outstanding = this.summaryQueue.getDepth() + this.summaryQueue.getActiveCount();
    if (outstanding >= config.summaryQueueMaxDepth) {
      this.summaryDroppedJobs += 1;
      this.storage.recordSummaryState(conversationId, 'failed', {
        errorMessage: 'Summary queue at capacity',
        countAsFailure: false,
        metadata: {
          phase: 'enqueue',
          reason: 'queue_full',
          max_depth: config.summaryQueueMaxDepth,
          outstanding,
        },
      });
      return;
    }

    if (this.queuedSummaryConversations.has(conversationId)) {
      memoryDebug(`[MemoryManager] Skipping duplicate summary enqueue for ${conversationId}`);
      return;
    }

    this.queuedSummaryConversations.add(conversationId);
    this.storage.recordSummaryState(conversationId, 'queued', {
      metadata: {
        phase: 'enqueue',
        waiting_depth: this.summaryQueue.getDepth(),
        active: this.summaryQueue.getActiveCount(),
      },
    });

    this.summaryQueue.enqueue(async () => {
      try {
        await this.runSummaryJob(conversationId);
      } catch (error) {
        recordMemoryFailure('summary', 'MemoryManager.runSummaryJob', error);
      } finally {
        this.queuedSummaryConversations.delete(conversationId);
      }
    });
  }

  private async runSummaryJob(conversationId: string): Promise<void> {
    const config = getMemoryConfig();
    const maxAttempts = Math.max(1, config.summaryJobMaxAttempts);

    if (!this.isConsentGrantedForConversation(conversationId)) {
      this.storage.recordSummaryState(conversationId, 'skipped_no_consent', {
        errorMessage: SUMMARY_NO_CONSENT_REASON,
        metadata: { phase: 'execute' },
      });
      return;
    }

    if (this.isSummaryCircuitOpen()) {
      this.summaryDroppedJobs += 1;
      this.storage.recordSummaryState(conversationId, 'failed', {
        errorMessage: 'Summary circuit breaker open',
        countAsFailure: false,
        metadata: {
          phase: 'execute',
          reason: 'circuit_open',
          open_until: new Date(this.summaryCircuit.openUntilMs).toISOString(),
        },
      });
      return;
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (!this.isConsentGrantedForConversation(conversationId)) {
        this.storage.recordSummaryState(conversationId, 'skipped_no_consent', {
          attempt,
          errorMessage: SUMMARY_NO_CONSENT_REASON,
          metadata: { phase: 'execute', reason: 'consent_revoked' },
        });
        return;
      }

      this.storage.recordSummaryState(conversationId, 'running', {
        attempt,
        metadata: {
          phase: 'execute',
          attempt,
          max_attempts: maxAttempts,
        },
      });

      try {
        await this.generateConversationSummary(conversationId);
        this.storage.recordSummaryState(conversationId, 'succeeded', {
          attempt,
          metadata: {
            phase: 'execute',
            attempt,
          },
        });
        this.summaryCircuit.consecutiveFailures = 0;
        this.summaryCircuit.openUntilMs = 0;
        return;
      } catch (error) {
        const errorMessage = this.getErrorMessage(error);
        const willRetry = attempt < maxAttempts;
        this.storage.recordSummaryState(conversationId, 'failed', {
          attempt,
          errorMessage,
          metadata: {
            phase: 'execute',
            attempt,
            max_attempts: maxAttempts,
            will_retry: willRetry,
          },
          countAsRetry: willRetry,
        });

        if (willRetry) {
          const backoffMs = config.summaryRetryBaseDelayMs * Math.pow(2, attempt - 1);
          await sleep(backoffMs);
          continue;
        }

        this.registerSummaryCircuitFailure(errorMessage);
        throw error;
      }
    }
  }

  private registerSummaryCircuitFailure(errorMessage: string): void {
    const config = getMemoryConfig();
    this.summaryCircuit.consecutiveFailures += 1;

    if (
      this.summaryCircuit.consecutiveFailures >=
      config.summaryCircuitBreakerFailureThreshold
    ) {
      this.summaryCircuit.openUntilMs = Date.now() + config.summaryCircuitBreakerCooldownMs;
      memoryDebug(
        `[MemoryManager] Summary circuit opened until ${new Date(
          this.summaryCircuit.openUntilMs
        ).toISOString()} after ${this.summaryCircuit.consecutiveFailures} failures: ${errorMessage}`
      );
    }
  }

  private isSummaryCircuitOpen(): boolean {
    if (this.summaryCircuit.openUntilMs === 0) {
      return false;
    }
    if (Date.now() < this.summaryCircuit.openUntilMs) {
      return true;
    }
    this.summaryCircuit.openUntilMs = 0;
    this.summaryCircuit.consecutiveFailures = 0;
    return false;
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (typeof error === 'string') return error;
    return 'Unknown error';
  }

  /**
   * Augment a user message with retrieved context from memory
   */
  async augmentWithMemory(
    userMessage: string,
    topK: number = 5,
    conversationId?: string,
    ownerUserId?: string,
    preferences: MemoryRuntimePreferences = resolveMemoryPreferences(this.storage)
  ): Promise<AugmentedPrompt> {
    try {
      if (this.storage.listPendingChromaDeletions().length > 0) {
        await this.retryPendingDeletions();
      }
      // R1-53: whose memory this is comes from the conversation when there is one.
      const conversationOwner = conversationId
        ? this.storage.getConversationOwnership(conversationId)?.ownerUserId ?? null
        : null;
      const userId = conversationOwner ?? ownerUserId ?? null;
      const includeProfile = userId ? this.isProfileConsentGranted(userId) : false;
      return await this.rag.augmentPrompt(userMessage, topK, conversationId, includeProfile, ownerUserId, preferences);
    } catch (error) {
      console.error('[MemoryManager] Error augmenting with memory:', error);
      return {
        original_query: userMessage,
        retrieved_context: [],
        enhanced_system_prompt: 'You are OrthoAI - a focused orthopedic research assistant.',
      };
    }
  }

  /**
   * Save or update a conversation summary and embed it for retrieval
   */
  async saveConversationSummary(conversationId: string, summary: string): Promise<void> {
    return withCopyOperation(`conversation:${conversationId}`, async () => {
      const owner = this.storage.getConversationOwnership(conversationId);
      if (owner && !owner.excludedFromSearch) await this.persistConversationSummary(conversationId, summary);
    });
  }

  private async persistConversationSummary(conversationId: string, summary: string): Promise<void> {
    if (!this.isConsentGrantedForConversation(conversationId)) {
      this.storage.recordSummaryState(conversationId, 'skipped_no_consent', {
        errorMessage: SUMMARY_NO_CONSENT_REASON,
        metadata: { phase: 'persist' },
      });
      return;
    }

    const contentHash = this.hashContent(summary);
    const existing = this.storage.getConversationSummary(conversationId);
    if (existing && existing.content_hash === contentHash) {
      return;
    }

    this.storage.saveConversationSummary(conversationId, summary, contentHash);

    try {
      await this.rag.upsertConversationSummaryEmbedding(conversationId, summary);
      this.storage.updateConversationSummaryEmbeddingStatus(conversationId, 'success');
    } catch (error) {
      this.storage.updateConversationSummaryEmbeddingStatus(
        conversationId,
        'failed',
        (error as Error).message
      );
    }
  }

  /**
   * Generate a conversation summary using recent messages
   * Phase 2: Called automatically every N messages
   */
  async generateConversationSummary(conversationId: string): Promise<void> {
    memoryDebug(`[MemoryManager] Starting summary generation for conversation ${conversationId}`);

    if (!this.isConsentGrantedForConversation(conversationId)) {
      this.storage.recordSummaryState(conversationId, 'skipped_no_consent', {
        errorMessage: SUMMARY_NO_CONSENT_REASON,
        metadata: { phase: 'generate' },
      });
      return;
    }

    try {
      const config = getMemoryConfig();

      // Fetch last 10 messages from the conversation (DB-limited)
      const recentMessagesDesc = this.storage.getConversationMessages(conversationId, {
        limit: 10,
        order: 'desc'
      });
      const recentMessages = recentMessagesDesc.reverse();

      memoryDebug(`[MemoryManager] Found ${recentMessages.length} messages to summarize`);

      if (recentMessages.length === 0) {
        console.warn('[MemoryManager] No messages to summarize');
        return;
      }

      // Call LLM API to generate summary
      const summaryModel = process.env.SUMMARY_MODEL || getDefaultModel();
      const { messages, maxTokens } = await fitSummaryRequest(summaryModel, recentMessages);
      const response = await fetchWithTimeoutAndRetry(
        getLlmChatUrl(),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: summaryModel,
            messages,
            temperature: 0.2,
            max_tokens: maxTokens,
            stream: false,
          }),
        },
        {
          timeoutMs: config.summaryRequestTimeoutMs,
          retries: config.summaryRequestRetries,
          retryDelayMs: 300,
        }
      );

      memoryDebug(`[MemoryManager] LLM summary response status: ${response.status}`);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`LLM API failed: ${response.status} ${response.statusText} - ${errorText}`);
      }

      const data = await response.json();
      const summary = data.choices?.[0]?.message?.content?.trim();

      memoryDebug(`[MemoryManager] Generated summary length: ${summary?.length || 0} chars`);

      if (summary) {
        // Save the summary and create embeddings
        await this.saveConversationSummary(conversationId, summary);
        recordMemorySuccess('summary');
        memoryDebug(`[MemoryManager] Summary saved for conversation ${conversationId}`);
      } else {
        throw new Error('Summary output was empty');
      }
    } catch (error) {
      recordMemoryFailure('summary', 'MemoryManager.generateConversationSummary', error);
      console.error('[MemoryManager] ✗ Error generating summary:', error);
      throw error;
    }
  }

  /**
   * Get a conversation summary
   */
  getConversationSummary(conversationId: string): ConversationSummary | null {
    return this.storage.getConversationSummary(conversationId);
  }

  getSummaryHealth(conversationId: string) {
    return this.storage.getSummaryHealth(conversationId);
  }

  getSummaryEvents(limit: number = 20, conversationId?: string) {
    return this.storage.getSummaryEvents(limit, conversationId);
  }

  /**
   * Save or update the single-user profile (requires explicit consent)
   */
  async saveUserProfile(userId: string, profile: string, consent: boolean): Promise<void> {
    return withCopyOperation(`document:${profileEmbeddingId(userId)}`, () => this.persistUserProfile(userId, profile, consent));
  }

  private async persistUserProfile(userId: string, profile: string, consent: boolean): Promise<void> {
    if (!consent) {
      console.warn('[MemoryManager] Profile update skipped: consent not granted');
      return;
    }

    this.setProfileConsent(userId, true);
    const contentHash = this.hashContent(profile);
    const existing = this.storage.getUserProfile(userId);
    if (existing?.embedding_status === 'success' && existing.content_hash === contentHash) {
      return;
    }

    this.storage.saveUserProfile(userId, profile, contentHash);

    try {
      // A replacement uses the same Chroma ID. A pending removal must finish first.
      const pending = this.storage.pendingChromaDeletion('document', profileEmbeddingId(userId));
      if (pending) {
        await this.rag.deleteUserProfileEmbedding(userId);
        this.storage.resolvePendingChromaDeletion(pending.id);
      }
      await this.rag.upsertUserProfileEmbedding(userId, profile);
      this.storage.updateUserProfileEmbeddingStatus(userId, 'success');
      recordMemorySuccess('profile');
    } catch (error) {
      recordMemoryFailure('profile', 'MemoryManager.saveUserProfile', error);
      this.storage.updateUserProfileEmbeddingStatus(
        userId,
        'failed',
        (error as Error).message
      );
    }
  }

  /**
   * Get the single-user profile
   */
  getUserProfile(userId: string): UserProfile | null {
    return this.storage.getUserProfile(userId);
  }

  /**
   * Clear single-user profile data and embeddings.
   * R1-11: the saved profile is always deleted. If its search copy cannot be
   * deleted (for example Chroma is off), the result says so and the deletion is
   * queued and retried until it succeeds.
   */
  async clearUserProfile(userId: string, revokeConsent = false): Promise<{ complete: boolean; error?: string }> {
    return withCopyOperation(`document:${profileEmbeddingId(userId)}`, async () => {
      this.storage.getDatabase().transaction(() => {
        if (revokeConsent) this.setProfileConsent(userId, false);
        this.storage.deleteUserProfile(userId);
      })();
      const error = await this.removePendingCopy('document', profileEmbeddingId(userId), () => this.rag.deleteUserProfileEmbedding(userId));
      if (error !== undefined) {
        recordMemoryFailure('profile', 'MemoryManager.clearUserProfile', new Error(error));
        return { complete: false, error };
      }
      recordMemorySuccess('profile');
      return { complete: true };
    });
  }

  /** Remove the search copies for chats already deleted in SQLite. */
  async removeConversationSearchCopies(conversationIds: string[]): Promise<{ pending: number; error?: string }> {
    let pending = 0;
    let error: string | undefined;
    for (const id of conversationIds) {
      const failure = await withCopyOperation(`conversation:${id}`, () => this.removePendingCopy('conversation', id));
      if (failure !== undefined) {
        pending += 1;
        error = failure;
      }
    }
    return { pending, error };
  }

  private async removePendingCopy(kind: 'document' | 'conversation', target: string, removeDocument?: () => Promise<void>): Promise<string | undefined> {
    const item = this.storage.pendingChromaDeletion(kind, target);
    if (!item) return;
    try {
      if (kind === 'document') {
        await (removeDocument ? removeDocument() : this.rag.deleteDocumentEmbedding(target));
      } else {
        if (!this.storage.getConversationOwnership(target)) {
          const { patternRecognizer } = await import('@/app/lib/learning/patternRecognition');
          patternRecognizer.deleteThemeFeedbackForConversations([target]);
        }
        await this.rag.deleteConversationEmbeddings(target);
      }
      this.storage.resolvePendingChromaDeletion(item.id);
    } catch (error) {
      const message = this.getErrorMessage(error);
      this.storage.failPendingChromaDeletion(item.id, message);
      return message;
    }
  }

  /** Safe to retry even when another caller is processing the same copy. */
  async retryPendingDeletions(): Promise<{ remaining: number }> {
    for (const { kind, target } of this.storage.listPendingChromaDeletions()) {
      await withCopyOperation(`${kind}:${target}`, () => this.removePendingCopy(kind, target));
    }
    return { remaining: this.storage.listPendingChromaDeletions().length };
  }

  /**
   * Update profile consent and enforce side effects on revocation
   */
  async updateProfileConsent(userId: string, consent: boolean): Promise<{ complete: boolean; error?: string }> {
    if (!consent) return this.clearUserProfile(userId, true);
    this.setProfileConsent(userId, true);
    return { complete: true };
  }

  /**
   * Set profile consent (local only)
   */
  setProfileConsent(userId: string, consent: boolean): void {
    this.storage.setPreference(profileConsentKey(userId), consent);
  }

  /**
   * R1-53: summaries are made for a conversation, so the consent that counts is its owner's.
   */
  isConsentGrantedForConversation(conversationId: string): boolean {
    const owner = this.storage.getConversationOwnership(conversationId)?.ownerUserId;
    return owner ? this.isProfileConsentGranted(owner) : false;
  }

  /**
   * Check whether profile consent is granted
   */
  isProfileConsentGranted(userId: string): boolean {
    const pref = this.storage.getPreference(profileConsentKey(userId));
    return pref?.data_type === 'boolean' ? pref.value === 'true' : false;
  }

  /**
   * Get a conversation by ID
   */
  getConversation(conversationId: string): Conversation | null {
    return this.storage.getConversation(conversationId);
  }

  /**
   * Get all messages in a conversation
   */
  getConversationMessages(
    conversationId: string,
    options?: { limit?: number; order?: 'asc' | 'desc' }
  ): Message[] {
    return this.storage.getConversationMessages(conversationId, options);
  }

  /**
   * Get count of messages in a conversation
   * Used for summary generation frequency (Phase 2)
   */
  getConversationMessageCount(conversationId: string, role?: 'user' | 'assistant'): number {
    return this.storage.getConversationMessageCount(conversationId, role);
  }

  /**
   * Get all conversations
   */
  getAllConversations(ownerUserId: string, limit?: number, offset?: number): Conversation[] {
    return this.storage.getAllConversations(ownerUserId, limit, offset);
  }

  /**
   * Update a conversation
   */
  updateConversation(conversationId: string, updates: Partial<Conversation>): void {
    this.storage.updateConversation(conversationId, updates);
  }

  /**
   * Delete a conversation
   */
  deleteConversation(conversationId: string): void {
    this.storage.deleteConversation(conversationId);
  }

  /**
   * Get memory system statistics
   */
  async getStats() {
    const sqliteStats = this.storage.getStats();
    const ragStats = await this.rag.getStats();
    return {
      sqlite: sqliteStats,
      rag: ragStats,
    };
  }

  getQueueDepths(): { embeddings: number; summaries: number } {
    return {
      embeddings: this.embeddingQueue.getDepth() + this.embeddingQueue.getActiveCount(),
      summaries: this.summaryQueue.getDepth() + this.summaryQueue.getActiveCount(),
    };
  }

  getSummaryOperationalSnapshot(limit: number = 20): {
    queue: {
      waiting: number;
      active: number;
      trackedConversations: number;
      maxDepth: number;
      dropped: number;
    };
    circuit: {
      isOpen: boolean;
      openUntil: string | null;
      consecutiveFailures: number;
      failureThreshold: number;
      cooldownMs: number;
    };
    health: SummaryHealthSnapshot;
    recentEvents: SummaryEventRecord[];
  } {
    const config = getMemoryConfig();
    const isOpen = this.isSummaryCircuitOpen();
    const health = this.storage.getSummaryHealthSnapshot(24);

    return {
      queue: {
        waiting: this.summaryQueue.getDepth(),
        active: this.summaryQueue.getActiveCount(),
        trackedConversations: this.queuedSummaryConversations.size,
        maxDepth: config.summaryQueueMaxDepth,
        dropped: this.summaryDroppedJobs,
      },
      circuit: {
        isOpen,
        openUntil: isOpen ? new Date(this.summaryCircuit.openUntilMs).toISOString() : null,
        consecutiveFailures: this.summaryCircuit.consecutiveFailures,
        failureThreshold: config.summaryCircuitBreakerFailureThreshold,
        cooldownMs: config.summaryCircuitBreakerCooldownMs,
      },
      health,
      recentEvents: this.storage.getSummaryEvents(limit),
    };
  }

  async waitForBackgroundIdle(timeoutMs: number = 5000): Promise<boolean> {
    const deadline = Date.now() + Math.max(50, timeoutMs);
    while (Date.now() < deadline) {
      const queueDepths = this.getQueueDepths();
      if (
        queueDepths.embeddings === 0 &&
        queueDepths.summaries === 0 &&
        this.queuedSummaryConversations.size === 0
      ) {
        return true;
      }
      await sleep(20);
    }
    return false;
  }

  /**
   * Format retrieved context for logging
   */
  formatContextForLogging(augmented: AugmentedPrompt): string {
    return this.rag.formatContextForLogging(augmented);
  }

  /**
   * Build a memory context block to append to system prompts
   */
  buildMemoryContextBlock(
    augmented: AugmentedPrompt,
    preferences: MemoryRuntimePreferences = resolveMemoryPreferences(this.storage)
  ): string {
    return this.rag.buildMemoryContextBlock(
      augmented.retrieved_context,
      augmented.original_query,
      preferences
    );
  }

  /**
   * Generate unique IDs
   */
  private generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  /**
   * Create a stable hash for content change detection
   */
  private hashContent(content: string): string {
    return createHash('sha256').update(content).digest('hex');
  }
}

/**
 * Global MemoryManager instance
 */
let memoryManagerInstance: MemoryManager | null = null;

/**
 * Get or create MemoryManager instance (singleton)
 */
export function getMemoryManager(): MemoryManager {
  if (!memoryManagerInstance) {
    memoryManagerInstance = new MemoryManager();
  }
  return memoryManagerInstance;
}

/**
 * Initialize memory system (call once at app startup)
 */
export async function initializeMemory(): Promise<void> {
  const manager = getMemoryManager();
  await manager.initialize();
}

export function resetMemoryManagerForTests(): void {
  closeStorage();
  memoryManagerInstance = null;
}

export { SQLiteStorage };
