/**
 * Privacy check, meaning-based comparison with the source corrections (R1-43; added on the operator's choice, 2026-12-07,
 * after M25 showed that a rephrased rare combination of facts passes every other layer).
 * A lesson whose meaning is too close to one source correction is refused, even if it shares no words with it.
 *
 * The embedding function comes from the caller (lesson code may not import the patient store's embedding code).
 * The closeness limit is set by a test with real embeddings and rephrased made-up cases; until then it is an input,
 * and a check that cannot run rejects the lesson.
 */

export type Embed = (text: string) => Promise<number[]>;

export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) throw new Error('Embeddings must have the same length.');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) throw new Error('An embedding is all zeros.');
  return dot / Math.sqrt(na * nb);
}

/**
 * Split a text into clauses: the pieces between sentence marks, semicolons, colons, commas and brackets, keeping those of at
 * least 3 words. A rare fact is usually one clause inside a longer, otherwise general text, so comparing whole texts would
 * dilute it; comparing clauses does not.
 */
export function clausesOf(text: string): string[] {
  return text
    .split(/[.!?;:,()\n]+/)
    .map(part => part.trim())
    .filter(part => part.split(/\s+/).length >= 3);
}

/**
 * The highest closeness between any clause of the lesson and any clause of any source correction, 0 to 1.
 * Falls back to the whole texts when a text has no clause of 3 words.
 */
export async function highestCloseness(lessonText: string, sourceTexts: readonly string[], embed: Embed): Promise<number> {
  if (sourceTexts.length === 0) return 0;
  const lessonClauses = clausesOf(lessonText);
  const sourceClauses = sourceTexts.flatMap(text => (clausesOf(text).length > 0 ? clausesOf(text) : [text]));
  const lessonPieces = lessonClauses.length > 0 ? lessonClauses : [lessonText];
  const sourceVectors = new Map<string, number[]>();
  for (const clause of new Set(sourceClauses)) sourceVectors.set(clause, await embed(clause));
  let highest = -1;
  for (const clause of lessonPieces) {
    const vector = await embed(clause);
    for (const sourceVector of sourceVectors.values()) highest = Math.max(highest, cosine(vector, sourceVector));
  }
  return highest;
}
