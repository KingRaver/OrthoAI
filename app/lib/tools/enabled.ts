// lib/tools/enabled.ts - which tools are on. Kept apart from index.ts so the executor can use it without a cycle.
import type { ChatCompletionTool } from 'openai/resources';
import { weatherTool, calcTool } from './definitions';

export const getTools = (): ChatCompletionTool[] => {
  if (process.env.ENABLE_GENERIC_TOOLS !== 'true') {
    return [];
  }
  return [...weatherTool, ...calcTool];
};
