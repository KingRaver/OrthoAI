// R02-L3: what one chat request carries through the pipeline. `app/api/llm/route.ts` fills it in
// step by step; the workflow, streaming and tool-loop modules read it.

import type { ChatCompletionMessageParam } from 'openai/resources/chat';
import type { detectRedFlags } from '@/app/lib/clinical/decisionSupport';
import type { getMemoryManager } from '@/app/lib/memory';
import type { resolveMemoryPreferences } from '@/app/lib/memory/preferences';
import type { StrategyDecision } from '@/app/lib/strategy/types';

export const DEBUG_METRICS = process.env.DEBUG_METRICS === 'true';
export const DEBUG_MEMORY = process.env.DEBUG_MEMORY === 'true' || DEBUG_METRICS;

/** R1-51: what, if anything, left this computer for the evidence search. Terms only; reported with the answer. */
export type ResearchReport = { remote: boolean; terms: string[]; needsApproval: boolean; failedSources: string[] };

/** What a failed request still has to report. It exists before anything that can fail has run. */
export interface FailureContext {
  noStore: boolean;
  conversationId: string | null;
  redFlagBlock: string;
  strategyDecision: StrategyDecision | null;
  strategyStartTime: number;
}

export interface ChatTurn extends FailureContext {
  userId: string;
  memory: ReturnType<typeof getMemoryManager>;
  /** R02-M2: this request's memory settings. They are passed along and never stored. */
  memorySettings: ReturnType<typeof resolveMemoryPreferences>;
  /** The newest question, or an empty string. */
  question: string;
  /** What is sent to the model: system prompt, retrieved context and history. */
  messages: ChatCompletionMessageParam[];
  /** The model to call. A fallback replaces it with the model that answered. */
  model: string;
  temperature: number;
  maxTokens: number;
  enableTools: boolean;
  redFlags: ReturnType<typeof detectRedFlags>;
  contextNote: string | null;
  lessonsUsed: string[];
  research: ResearchReport | null;
  modeUsed: string;
  modeInteractionId: string;
  /** R1-29: Cancel. Aborting it stops every model request this turn opened. */
  abort: AbortController;
}
