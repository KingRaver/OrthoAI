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
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
