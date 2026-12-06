/**
 * Session runner: prompt files out, reply files in. I (Claude, in a Claude Code session) launch the subagents with the
 * model each reviewer is assigned to, and save each reply as a file; the engine's `ingest` step checks it.
 * The reviewer model is never chosen by a reply: this table is the only place it is set.
 */
import fs from 'fs';
import path from 'path';
import type { Reviewer } from '../core';
import type { Run } from '../run';

/** Claude models only. The local candidate models never review, write or judge. */
export const REVIEWER_MODELS: Record<Reviewer, string> = { A: 'claude-opus-5-5', B: 'claude-sonnet-5-5' };

export interface PendingPrompt {
  file: string;
  reviewer: Reviewer;
  model: string;
  replyName: string;
}

/** Prompt files of a round that have no stored reply yet. */
export function pendingPrompts(run: Run, round: number): PendingPrompt[] {
  const promptDir = path.join(run.roundDir(round), 'prompts');
  const replyDir = path.join(run.roundDir(round), 'replies');
  if (!fs.existsSync(promptDir)) return [];
  return fs
    .readdirSync(promptDir)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => {
      const reviewer = name[0] as Reviewer;
      const replyName = name.replace(/\.md$/, '.json');
      return { file: path.join(promptDir, name), reviewer, model: REVIEWER_MODELS[reviewer], replyName };
    })
    .filter((p) => !fs.existsSync(path.join(replyDir, p.replyName)));
}
