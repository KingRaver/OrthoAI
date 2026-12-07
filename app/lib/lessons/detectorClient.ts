/**
 * Client for the local de-identification helper (R1-43, layer L3; specs/PRIVATE_LEARNING.md section 7.1).
 * It starts `scripts/privacy/openmed_helper.py` as a child process on this computer and talks to it one JSON line at a time.
 * Nothing is sent anywhere else, and the model runs offline once it has been downloaded (`scripts/privacy/setup.sh`).
 *
 * Any failure rejects the call, and the privacy stack then rejects the lesson: the helper not installed, not ready in time,
 * a request that times out, an error answer, or the process exiting. Error messages name the kind of failure, never the text.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import path from 'path';
import type { DetectedEntity, LocalDetector } from './detector';

export interface DetectorClientOptions {
  /** Path to the python that has the packages. Default: the helper's own environment under `.data`. */
  python?: string;
  /** Path to the helper script. Default: `scripts/privacy/openmed_helper.py`. */
  script?: string;
  /** How long to wait for the model to load. */
  readyTimeoutMs?: number;
  /** How long to wait for one answer. */
  requestTimeoutMs?: number;
  /** Extra environment for the helper (for tests). */
  env?: Record<string, string>;
}

export interface DetectorClient {
  detect: LocalDetector;
  close(): void;
}

interface Pending {
  resolve: (entities: DetectedEntity[]) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export function defaultHelperPaths(): { python: string; script: string } {
  return {
    python: path.join(process.cwd(), '.data', 'privacy-venv', 'bin', 'python'),
    script: path.join(process.cwd(), 'scripts', 'privacy', 'openmed_helper.py'),
  };
}

/** Start the helper. Resolves when the model is loaded. Rejects if it cannot start. */
export function startDetectorClient(options: DetectorClientOptions = {}): Promise<DetectorClient> {
  const defaults = defaultHelperPaths();
  const python = options.python ?? defaults.python;
  const script = options.script ?? defaults.script;
  const readyTimeoutMs = options.readyTimeoutMs ?? 180_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 60_000;

  return new Promise((resolveClient, rejectClient) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      // Offline: the model must already be downloaded. The helper never needs the network to read text.
      child = spawn(python, [script], {
        env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', ...options.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      rejectClient(new Error('The detector helper could not be started.'));
      return;
    }

    const pending = new Map<number, Pending>();
    let nextId = 1;
    let ready = false;
    let closed = false;
    let buffer = '';

    const failAll = (message: string) => {
      for (const [id, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(message));
        pending.delete(id);
      }
    };

    const readyTimer = setTimeout(() => {
      if (!ready) {
        closed = true;
        child.kill();
        rejectClient(new Error('The detector helper was not ready in time.'));
      }
    }, readyTimeoutMs);

    child.on('error', () => {
      clearTimeout(readyTimer);
      closed = true;
      failAll('The detector helper stopped.');
      if (!ready) rejectClient(new Error('The detector helper could not be started.'));
    });
    child.on('exit', () => {
      clearTimeout(readyTimer);
      closed = true;
      failAll('The detector helper stopped.');
      if (!ready) rejectClient(new Error('The detector helper exited before it was ready.'));
    });
    // Its error output is never read or kept: it could echo text.
    child.stderr.on('data', () => undefined);

    child.stdout.on('data', chunk => {
      buffer += chunk.toString('utf8');
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        let message: { ready?: boolean; id?: number; entities?: DetectedEntity[]; error?: string };
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.ready !== undefined && !ready) {
          if (message.ready) {
            ready = true;
            clearTimeout(readyTimer);
            resolveClient(client);
          } else {
            clearTimeout(readyTimer);
            closed = true;
            child.kill();
            rejectClient(new Error('The detector helper could not load its model.'));
          }
          continue;
        }
        const entry = typeof message.id === 'number' ? pending.get(message.id) : undefined;
        if (!entry || typeof message.id !== 'number') continue;
        clearTimeout(entry.timer);
        pending.delete(message.id);
        if (message.error) entry.reject(new Error('The detector helper reported an error.'));
        else entry.resolve(Array.isArray(message.entities) ? message.entities : []);
      }
    });

    const client: DetectorClient = {
      detect: text =>
        new Promise<DetectedEntity[]>((resolve, reject) => {
          if (closed) {
            reject(new Error('The detector helper is not running.'));
            return;
          }
          const id = nextId++;
          const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error('The detector helper did not answer in time.'));
          }, requestTimeoutMs);
          pending.set(id, { resolve, reject, timer });
          child.stdin.write(JSON.stringify({ id, text }) + '\n', error => {
            if (error) {
              clearTimeout(timer);
              pending.delete(id);
              reject(new Error('The detector helper is not running.'));
            }
          });
        }),
      close() {
        closed = true;
        clearTimeout(readyTimer);
        failAll('The detector helper was closed.');
        child.stdin.end();
        child.kill();
      },
    };
  });
}
