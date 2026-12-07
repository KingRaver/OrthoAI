/**
 * Layer 2 of the lesson format: the normaliser (R1-42, specs/PRIVATE_LEARNING.md section 6).
 *
 * It fixes known wrapping before the strict check, and nothing else. Each step is named, tested and logged when it fires,
 * so a model that starts to depend on a step shows up in the log. It never edits the contents of a field.
 * A new step needs a test and the operator's approval.
 */

export interface NormalizerResult {
  text: string;
  /** Names of the steps that changed something, in order. Empty when the reply was already clean. */
  steps: string[];
}

/** Step 1 (the only one so far): remove one ```json fence around the whole reply (seen in M22 with the schema off). */
const FENCE = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/;

export function normalizeDraftReply(raw: string): NormalizerResult {
  const trimmed = raw.trim();
  const fenced = FENCE.exec(trimmed);
  if (fenced) return { text: fenced[1].trim(), steps: ['remove_json_fence'] };
  return { text: trimmed, steps: [] };
}
