// app/lib/llm/promptFit.ts
// R1-27: cut an oversized prompt safely, and say what was cut.
//
// Rule, in this order, until the prompt and a reply fit inside the model's context size:
//   1. Drop retrieved background blocks, least important first. A block is kept whole or dropped whole,
//      so no block is ever cut in the middle of a sentence or a dose.
//   2. Drop the oldest earlier turns, never the newest message.
//   3. If it still does not fit, refuse with a clear message. The patient's case, the standing
//      instructions and the user's own newest message are never cut.
// The reply keeps at least half the window, or the whole requested limit if that is smaller, while
// retrieved blocks are being weighed. Only earlier turns may use that space after the blocks are gone.

import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import {
  CONTEXT_SAFETY_MARGIN_TOKENS,
  ContextTooSmallError,
  MIN_REPLY_TOKENS,
  estimateTokens,
} from './contextSize';

/** Counts the tokens in a piece of text. The route passes the model server's own tokenizer (R1-28). */
export type TokenCounter = (text: string) => Promise<number>;

const MESSAGE_OVERHEAD_TOKENS = 8;

export interface PromptBlock {
  /** Short name used in the note shown to the reader, for example "knowledge". */
  label: string;
  /** Text that is appended to the system prompt, including its leading blank line. */
  text: string;
  /** Higher stays longer. Blocks are dropped from the lowest priority up. */
  priority: number;
  /** A block that is never dropped (the patient's case). */
  required?: boolean;
}

export interface PromptFitInput {
  model: string;
  contextTokens: number;
  /** The standing instructions. Never cut. */
  basePrompt: string;
  blocks: PromptBlock[];
  /** Earlier turns plus the newest message, oldest first. The last item is the newest message. */
  history: ChatCompletionMessageParam[];
  requestedMaxTokens: number;
  /** Defaults to a cautious estimate. */
  countTokens?: TokenCounter;
  /** Text the context frame adds when at least one block is sent (R02-M3); counted so the budget is true. */
  contextFrameText?: string;
}

export interface PromptFitResult {
  /** The standing instructions only. Retrieved text is in contextText (R02-M3). */
  systemPrompt: string;
  /** The blocks that were kept, joined. Empty when none. It goes in a context message, not the system prompt. */
  contextText: string;
  history: ChatCompletionMessageParam[];
  droppedBlocks: string[];
  droppedTurns: number;
  promptTokens: number;
  /** One sentence for the reader, or null when nothing was cut. */
  note: string | null;
}

function messageText(message: ChatCompletionMessageParam): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  return content == null ? '' : JSON.stringify(content);
}

export async function fitPromptToContext(input: PromptFitInput): Promise<PromptFitResult> {
  const { model, contextTokens, basePrompt, requestedMaxTokens } = input;
  const count: TokenCounter = input.countTokens ?? (async text => estimateTokens(text));
  let blocks = [...input.blocks];
  let history = [...input.history];
  const droppedBlocks: string[] = [];
  let droppedTurns = 0;

  // Each piece is counted once; the totals below only add these numbers.
  const baseTokens = (await count(basePrompt)) + MESSAGE_OVERHEAD_TOKENS;
  const frameTokens = input.contextFrameText ? await count(input.contextFrameText) : 0;
  const blockTokens = new Map<PromptBlock, number>();
  for (const block of blocks) blockTokens.set(block, await count(block.text));
  const turnTokens = new Map<ChatCompletionMessageParam, number>();
  for (const turn of history) turnTokens.set(turn, (await count(messageText(turn))) + MESSAGE_OVERHEAD_TOKENS);

  const total = () =>
    baseTokens +
    (blocks.length > 0 ? frameTokens : 0) +
    blocks.reduce((sum, block) => sum + (blockTokens.get(block) ?? 0), 0) +
    history.reduce((sum, turn) => sum + (turnTokens.get(turn) ?? 0), 0);

  // 1. Retrieved blocks may use what is left after a reply of up to half the window.
  const replyReserve = Math.min(requestedMaxTokens, Math.floor(contextTokens / 2));
  const promptBudget = contextTokens - replyReserve - CONTEXT_SAFETY_MARGIN_TOKENS;
  const droppable = [...blocks].filter(b => !b.required).sort((a, b) => a.priority - b.priority);
  for (const block of droppable) {
    if (total() <= promptBudget) break;
    blocks = blocks.filter(b => b !== block);
    droppedBlocks.push(block.label);
  }

  // 2. Earlier turns may use what is left after the smallest reply worth sending.
  const hardBudget = contextTokens - MIN_REPLY_TOKENS - CONTEXT_SAFETY_MARGIN_TOKENS;
  while (total() > hardBudget && history.length > 1) {
    history = history.slice(1);
    droppedTurns += 1;
    // Keep the conversation starting at a user turn (some chat templates refuse anything else).
    while (history.length > 1 && history[0].role !== 'user') {
      history = history.slice(1);
      droppedTurns += 1;
    }
  }

  // 3. Last resort: required blocks and the newest message are never cut.
  if (total() > hardBudget) {
    throw new ContextTooSmallError(model, contextTokens, total());
  }

  const parts: string[] = [];
  if (droppedBlocks.length > 0) parts.push(`background text (${droppedBlocks.join(', ')})`);
  if (droppedTurns > 0) parts.push(`${droppedTurns} earlier ${droppedTurns === 1 ? 'message' : 'messages'}`);
  const note = parts.length > 0
    ? `Left out to fit the model's size limit (${contextTokens} tokens): ${parts.join(' and ')}.`
    : null;

  return {
    systemPrompt: basePrompt,
    contextText: blocks.map(b => b.text).join(''),
    history,
    droppedBlocks,
    droppedTurns,
    promptTokens: total(),
    note,
  };
}
