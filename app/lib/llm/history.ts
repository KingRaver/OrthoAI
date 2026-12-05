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

/**
 * R1-17: BioMistral's chat template refuses a history whose turns do not alternate
 * user, assistant, user, ... (HTTP 400, "Conversation roles must alternate").
 * Two user turns in a row happen when an earlier question got no answer (its error
 * bubble is left out, R1-15). Consecutive turns with the same role are joined into
 * one turn, in order, so nothing the operator wrote is dropped.
 */
export function mergeConsecutiveRoles<T extends HistoryMessage>(messages: readonly T[]): T[] {
  const merged: T[] = [];
  for (const message of messages) {
    const previous = merged[merged.length - 1];
    if (
      previous &&
      previous.role === message.role &&
      typeof previous.content === 'string' &&
      typeof message.content === 'string'
    ) {
      merged[merged.length - 1] = { ...previous, content: `${previous.content}\n\n${message.content}` };
    } else {
      merged.push(message);
    }
  }
  return merged;
}

/** The history the models receive: recent, starting with a user turn, alternating. */
export function prepareHistory<T extends HistoryMessage>(messages: readonly T[], maxMessages = 10): T[] {
  return mergeConsecutiveRoles(trimHistoryToUserStart(messages, maxMessages));
}

