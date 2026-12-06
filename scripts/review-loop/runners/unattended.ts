/**
 * Unattended runner: INTERFACE ONLY. Not built, not enabled.
 *
 * It would make the same model call the session runner leaves to a person, through headless Claude Code or the Agent SDK.
 * Do not implement it until all of these exist and the user has approved (see guides/REVIEW_LOOP.md):
 *  - a sandbox (container or the Claude Code sandbox) on a separate copy of the repo
 *  - a settings file with no hooks and no MCP servers (headless mode loads them without asking)
 *  - network access limited to the model API
 *  - a spending cap and a separate API key
 */
import type { Reviewer } from '../core';

export interface ModelCall {
  reviewer: Reviewer;
  model: string;
  prompt: string;
}

export interface UnattendedRunner {
  /** Returns the raw reply text. The engine checks it against the schema like any other reply. */
  call(request: ModelCall): Promise<string>;
}
