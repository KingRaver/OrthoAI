/**
 * The weekly schedule (R1-48, Q30): while the app is running and idle, check once an hour whether a run is due. A scheduled run
 * waits a week since the last one and never starts while a chat is going on (10 quiet minutes). `LESSON_SCHEDULER=off` turns it off.
 * Real patients are excluded from learning by default (D18), so a scheduled run only ever draws on patients someone included.
 */

let lastChat = 0;
let timer: NodeJS.Timeout | null = null;

/** Called by the chat route on every request. */
export function noteChatActivity(now: number = Date.now()): void {
  lastChat = now;
}

export function lastChatActivity(): number {
  return lastChat;
}

export function startLessonScheduler(run: () => Promise<unknown>, everyMs = 60 * 60 * 1000): void {
  if (process.env.LESSON_SCHEDULER === 'off' || timer) return;
  timer = setInterval(() => {
    void run().catch(() => undefined); // a failed run is recorded by the loop; nothing here may crash the server
  }, everyMs);
  timer.unref?.();
}

export function stopLessonScheduler(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
