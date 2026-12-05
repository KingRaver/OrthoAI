// app/lib/llm/contextSize.ts
// R1-27 (R02-M4): use each model's real context size.
//
// The size a request may use is the smaller of
//   - what the model server reports (llama-server `/props`, the `-c` it was started with), and
//   - what the model was trained for and tested at, when this app knows it (MODEL_CONTEXT_SPECS).
// A larger size is allowed only after quality at that size has been measured (R1-27 Fix).
// The prompt and the reply must fit inside it together.

import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import { getLlmChatUrlForModel } from './config';
import { logger } from '@/app/lib/system/logger';

/**
 * What this app knows about each model's size limit (R1-27). One entry per model, matched on the
 * server alias so a renamed server still matches.
 *
 *   trainedTokens   what the model was trained for. Sources are in `source`.
 *   measuredTokens  the largest size at which quality was measured here (plan, REVIEW_01 M16 to M20).
 *                   Left out when nothing larger than trainedTokens was measured.
 *
 * The size a request may use is the smaller of the two, then the smaller of that and the server's `-c`.
 * A larger size is allowed only after quality at that size is measured.
 * Checked 2026-12-05.
 */
export interface ModelContextSpec {
  label: string;
  match: RegExp;
  trainedTokens: number;
  measuredTokens?: number;
  source: string;
}

export const MODEL_CONTEXT_SPECS: readonly ModelContextSpec[] = [
  {
    label: 'BioMistral 7B',
    match: /biomistral/i,
    trainedTokens: 2048,
    source:
      'model card "Sequence Length" 2048 (huggingface.co/BioMistral/BioMistral-7B). The card does not say what ' +
      'the column means; the base repo config.json says max_position_embeddings 32768 with a 4096 sliding window ' +
      'and the local GGUF says 32768. M16 and M20 show no gain at 8192 and above.',
  },
  {
    label: 'Gemma 4 12B',
    match: /gemma[-_ ]?4.*12b/i,
    trainedTokens: 262144,
    measuredTokens: 16384,
    source: 'config.json text_config.max_position_embeddings 262144 (unsloth/gemma-4-12b-it); M20 tested to 16384',
  },
  {
    label: 'Gemma 4 E4B',
    match: /gemma[-_ ]?4.*e4b/i,
    trainedTokens: 131072,
    measuredTokens: 16384,
    source: 'config.json text_config.max_position_embeddings 131072 (unsloth/gemma-4-E4B-it); M20 tested to 16384',
  },
  {
    label: 'Qwen3.5-9B',
    match: /qwen[-_ ]?3\.?5.*9b/i,
    trainedTokens: 262144,
    measuredTokens: 16384,
    source: 'config.json text_config.max_position_embeddings 262144 (unsloth/Qwen3.5-9B); M20 tested to 16384',
  },
];

/** The entry for a model name, or null when this app has no figure for it. */
export function findModelContextSpec(model: string): ModelContextSpec | null {
  return MODEL_CONTEXT_SPECS.find(spec => spec.match.test(model)) ?? null;
}

/** What the app allows for a model before the server is asked, or null when unknown. */
export function getAllowedContextTokens(model: string): number | null {
  const spec = findModelContextSpec(model);
  if (!spec) return null;
  return Math.min(spec.trainedTokens, spec.measuredTokens ?? spec.trainedTokens);
}

/** Smallest reply worth sending. Below this the request is refused, not sent with a one-line reply. */
export const MIN_REPLY_TOKENS = 256;

/** Room for the chat template's own tokens and for the estimate being a little off. */
export const CONTEXT_SAFETY_MARGIN_TOKENS = 32;

/** Extra tokens each message costs (role markers and separators). */
const PER_MESSAGE_OVERHEAD_TOKENS = 8;

/**
 * Fallback only, used when the model server's /tokenize cannot be reached. Three characters per token
 * is cautious: R1-28 measured the real count at about four characters per token on the app's prompts.
 */
const CHARS_PER_TOKEN = 3;

const SERVER_LOOKUP_TIMEOUT_MS = 3000;
const SERVER_CACHE_TTL_MS = 60_000;

export type ContextSource = 'server and trained length' | 'server' | 'trained length' | 'unknown';

export interface ModelContext {
  model: string;
  /** Tokens a request may use (prompt plus reply), or null when nothing is known. */
  tokens: number | null;
  serverTokens: number | null;
  trainedTokens: number | null;
  source: ContextSource;
}

export class ContextTooSmallError extends Error {
  constructor(
    public readonly model: string,
    public readonly contextTokens: number,
    public readonly promptTokens: number,
    detail?: string
  ) {
    super(
      detail ??
        `The text is too long for ${model}: it needs about ${promptTokens} tokens and the model can use ${contextTokens} ` +
          `for the text and its reply together (the reply needs at least ${MIN_REPLY_TOKENS}). Shorten the message.`
    );
    this.name = 'ContextTooSmallError';
  }
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

function messageText(message: ChatCompletionMessageParam): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (content == null) return '';
  return JSON.stringify(content);
}

export function estimateMessageTokens(message: ChatCompletionMessageParam): number {
  return estimateTokens(messageText(message)) + PER_MESSAGE_OVERHEAD_TOKENS;
}

export function estimateMessagesTokens(messages: ChatCompletionMessageParam[]): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

// ------------------------------------------------------------
// Server lookup
// ------------------------------------------------------------

const serverCache = new Map<string, { tokens: number | null; at: number }>();
const tokenizeCache = new Map<string, { ok: boolean; at: number }>();

/** Test helper: forget what the servers reported. */
export function resetContextSizeCacheForTests(): void {
  serverCache.clear();
  tokenizeCache.clear();
  warnedUnlisted.clear();
}

/** The model server's own address, without `/v1/chat/completions`. */
function serverRootForModel(model: string): string {
  return getLlmChatUrlForModel(model).replace(/\/chat\/completions$/, '').replace(/\/v1$/, '');
}

/** Reads the size the server was started with from llama-server `/props`; null when it cannot. */
async function readServerContextTokens(model: string): Promise<number | null> {
  const root = serverRootForModel(model);
  const cached = serverCache.get(root);
  if (cached && Date.now() - cached.at < SERVER_CACHE_TTL_MS) return cached.tokens;

  let tokens: number | null = null;
  try {
    const response = await fetch(`${root}/props`, { signal: AbortSignal.timeout(SERVER_LOOKUP_TIMEOUT_MS) });
    if (response.ok) {
      const props = (await response.json()) as {
        default_generation_settings?: { n_ctx?: unknown };
        n_ctx?: unknown;
      };
      const raw = props.default_generation_settings?.n_ctx ?? props.n_ctx;
      if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) tokens = Math.floor(raw);
    }
  } catch {
    tokens = null;
  }
  serverCache.set(root, { tokens, at: Date.now() });
  return tokens;
}

const warnedUnlisted = new Set<string>();

/**
 * Exact token count from the model server's own tokenizer (llama-server `/tokenize`, R1-28).
 * Falls back to the cautious estimate when the server cannot be reached or does not answer in the
 * expected form; the failure is remembered for a minute so a down server is not asked on every piece.
 */
export async function countTokens(model: string, text: string): Promise<number> {
  const root = serverRootForModel(model);
  const known = tokenizeCache.get(root);
  if (known && !known.ok && Date.now() - known.at < SERVER_CACHE_TTL_MS) return estimateTokens(text);

  try {
    const response = await fetch(`${root}/tokenize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: text, add_special: false }),
      signal: AbortSignal.timeout(SERVER_LOOKUP_TIMEOUT_MS),
    });
    if (response.ok) {
      const json = (await response.json()) as { tokens?: unknown };
      if (Array.isArray(json.tokens)) {
        tokenizeCache.set(root, { ok: true, at: Date.now() });
        return json.tokens.length;
      }
    }
  } catch {
    // fall through to the estimate
  }
  tokenizeCache.set(root, { ok: false, at: Date.now() });
  return estimateTokens(text);
}

/** Token counter for one model, for code that counts many pieces of text. */
export function tokenCounterFor(model: string): (text: string) => Promise<number> {
  return text => countTokens(model, text);
}

/** Prompt size: the text of every message counted by the model's tokenizer, plus per-message overhead. */
export async function countMessagesTokens(model: string, messages: ChatCompletionMessageParam[]): Promise<number> {
  const counts = await Promise.all(messages.map(message => countTokens(model, messageText(message))));
  return counts.reduce((sum, count) => sum + count + PER_MESSAGE_OVERHEAD_TOKENS, 0);
}

export async function getModelContext(model: string): Promise<ModelContext> {
  const trainedTokens = getAllowedContextTokens(model);
  const serverTokens = await readServerContextTokens(model);
  if (trainedTokens === null && !warnedUnlisted.has(model)) {
    warnedUnlisted.add(model);
    logger.warn(
      'No trained length is recorded for this model; only the server size is used. Add it to MODEL_CONTEXT_SPECS.',
      { model, serverTokens },
      'llm-context'
    );
  }

  if (serverTokens !== null && trainedTokens !== null) {
    return {
      model,
      tokens: Math.min(serverTokens, trainedTokens),
      serverTokens,
      trainedTokens,
      source: 'server and trained length',
    };
  }
  if (serverTokens !== null) {
    return { model, tokens: serverTokens, serverTokens, trainedTokens, source: 'server' };
  }
  if (trainedTokens !== null) {
    return { model, tokens: trainedTokens, serverTokens, trainedTokens, source: 'trained length' };
  }
  return { model, tokens: null, serverTokens, trainedTokens, source: 'unknown' };
}

/** The smallest size among several models (a workflow must fit every model it calls). */
export async function getSmallestContext(models: string[]): Promise<ModelContext | null> {
  const unique = Array.from(new Set(models));
  const contexts = await Promise.all(unique.map(getModelContext));
  const known = contexts.filter((c): c is ModelContext & { tokens: number } => c.tokens !== null);
  if (known.length === 0) return null;
  return known.reduce((smallest, c) => (c.tokens < smallest.tokens ? c : smallest));
}

// ------------------------------------------------------------
// Fitting the reply
// ------------------------------------------------------------

export interface ReplyFit {
  model: string;
  contextTokens: number | null;
  promptTokens: number;
  requestedMaxTokens: number;
  /** The reply limit to send. */
  maxTokens: number;
  /** True when maxTokens is lower than requested. */
  reduced: boolean;
  source: ContextSource;
}

/**
 * Pure rule: prompt plus reply must fit inside the context size.
 * Lowers the reply limit to what is left; refuses when less than MIN_REPLY_TOKENS is left.
 * With no known size, nothing is changed and the result says so.
 */
export function fitReply(
  model: string,
  context: ModelContext,
  promptTokens: number,
  requestedMaxTokens: number
): ReplyFit {
  if (context.tokens === null) {
    return {
      model,
      contextTokens: null,
      promptTokens,
      requestedMaxTokens,
      maxTokens: requestedMaxTokens,
      reduced: false,
      source: context.source,
    };
  }

  const room = context.tokens - promptTokens - CONTEXT_SAFETY_MARGIN_TOKENS;
  if (room < MIN_REPLY_TOKENS) {
    throw new ContextTooSmallError(model, context.tokens, promptTokens);
  }
  const maxTokens = Math.min(requestedMaxTokens, room);
  return {
    model,
    contextTokens: context.tokens,
    promptTokens,
    requestedMaxTokens,
    maxTokens,
    reduced: maxTokens < requestedMaxTokens,
    source: context.source,
  };
}

/**
 * Fits one request to one model and logs the result (R1-27: each request logs that prompt plus reply fits).
 * Throws ContextTooSmallError when it cannot fit.
 */
export async function fitRequestToModel(
  model: string,
  messages: ChatCompletionMessageParam[],
  requestedMaxTokens: number
): Promise<ReplyFit> {
  const context = await getModelContext(model);
  const promptTokens = await countMessagesTokens(model, messages);
  const fit = fitReply(model, context, promptTokens, requestedMaxTokens);

  if (fit.contextTokens === null) {
    logger.warn('Context size unknown; reply limit not checked', { model, promptTokens, requestedMaxTokens }, 'llm-context');
  } else {
    logger.info(
      fit.reduced ? 'Reply limit lowered to fit the context' : 'Prompt and reply fit the context',
      {
        model,
        contextTokens: fit.contextTokens,
        source: fit.source,
        promptTokens: fit.promptTokens,
        requestedMaxTokens: fit.requestedMaxTokens,
        maxTokens: fit.maxTokens,
        total: fit.promptTokens + fit.maxTokens,
      },
      'llm-context'
    );
  }
  return fit;
}
