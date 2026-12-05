// app/lib/llm/timeout.ts
// D9, R1-30: every model call stops at the time limit with a clear message.

import { getLlmRequestTimeoutMs } from './config';

export class ModelCallTimeoutError extends Error {
  constructor(public readonly timeoutMs: number, url: string) {
    super(
      `The model did not answer within ${Math.round(timeoutMs / 60000)} minutes and was stopped (${url}).`
    );
    this.name = 'ModelCallTimeoutError';
  }
}

/**
 * fetch() that aborts after the configured model-call time limit.
 * Used for each separate model call (a chain step, an ensemble vote, a stream).
 */
export async function fetchWithModelTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  const timeoutMs = getLlmRequestTimeoutMs();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  // Respect a caller's own abort signal too (Cancel).
  const callerSignal = init.signal;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new ModelCallTimeoutError(timeoutMs, url);
    if (callerSignal?.aborted) throw new ModelCallCancelledError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The caller stopped the request (Cancel). Not an error to report as a failed step. */
export class ModelCallCancelledError extends Error {
  constructor() {
    super('The request was cancelled.');
    this.name = 'ModelCallCancelledError';
  }
}

export interface ModelStream {
  response: Response;
  /** Stops the time limit. Call when the body has been read to the end or abandoned. */
  release: () => void;
  /** The error to throw if reading the body failed because the time limit was reached, else null. */
  timeoutError: () => ModelCallTimeoutError | null;
}

/**
 * Like fetchWithModelTimeout, but the time limit keeps running while the body is read, so a streamed
 * answer stops at the limit too (D9). Cancel (the caller's signal) aborts the model request, which
 * makes llama-server stop generating.
 */
export async function fetchModelStream(url: string, init: RequestInit = {}): Promise<ModelStream> {
  const timeoutMs = getLlmRequestTimeoutMs();
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const callerSignal = init.signal;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return {
      response,
      release: () => clearTimeout(timer),
      timeoutError: () => (timedOut ? new ModelCallTimeoutError(timeoutMs, url) : null),
    };
  } catch (error) {
    clearTimeout(timer);
    if (timedOut) throw new ModelCallTimeoutError(timeoutMs, url);
    if (callerSignal?.aborted) throw new ModelCallCancelledError();
    throw error;
  }
}
