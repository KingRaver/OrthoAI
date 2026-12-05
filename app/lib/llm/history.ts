// app/lib/llm/history.ts
// R1-16: the history sent to a model must start with a user message.

export type HistoryMessage = { role?: string; content?: unknown };

/**
 * Keep at most `maxMessages` of the most recent messages, then drop any
 * leading messages until the first user message. Cutting by count alone can
 * start the history with an assistant message from the sixth question on.
 */
export function trimHistoryToUserStart<T extends HistoryMessage>(
  messages: readonly T[],
  maxMessages = 10
): T[] {
  const recent = messages.slice(-maxMessages);
  const firstUser = recent.findIndex(message => message.role === 'user');
  return firstUser === -1 ? [] : recent.slice(firstUser);
}
