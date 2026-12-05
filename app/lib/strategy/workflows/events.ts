// app/lib/strategy/workflows/events.ts
// R1-29 (D8): what a running workflow reports to the chat screen.

export type WorkflowProgress = {
  type: 'progress';
  /** 'ensemble' for the parallel drafts, then the chain step's role (refine, review, ...). */
  phase: string;
  model: string;
  status: 'started' | 'done' | 'failed';
  /** 1-based position in the chain, when the phase is a chain step. */
  step?: number;
  steps?: number;
};

export type WorkflowText = {
  type: 'text';
  /** Text of the answer as the last step writes it. */
  delta: string;
};

export type WorkflowEvent = WorkflowProgress | WorkflowText;

export interface WorkflowRunOptions {
  /** Cancel: aborting stops every model request this workflow has open. */
  signal?: AbortSignal;
  onEvent?: (event: WorkflowEvent) => void;
  /** Stream the last chain step's text as it is written (only meaningful when the merge strategy is 'last'). */
  streamText?: boolean;
}
