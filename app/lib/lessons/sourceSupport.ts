import type { PrivacyInput } from './validator';

export function guidanceSentences(text: string): string[] {
  return text.normalize('NFC').trim().split(/(?<=[.!?])\s+/)
    .map(sentence => sentence.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

function normalizePhrases(sentence: string): string {
  return sentence
    .replace(/\bROM\b/g, 'range of motion')
    .toLowerCase()
    .replace(/^(?:write down|note down)\b/, 'document')
    .replace(/\bat the follow-up appointment\b/g, 'at the follow-up visit')
    .replace(/\b(?:initially noticed|first noticed)\b/g, 'first observed')
    .replace(/\bphysiotherapy\b/g, 'physical therapy')
    .replace(/\b(which|the|an?|earlier) (?:x-ray|plain film)\b/g, '$1 radiograph');
}

/**
 * Match complete sentences against the supplied excerpts. Preserve numbers,
 * qualifiers and the remaining wording after expanding equivalent phrases.
 */
export function sourceSupport(citations: readonly string[], match: 'exact' | 'phrases'): (draft: PrivacyInput) => boolean {
  const normalize = match === 'phrases' ? normalizePhrases : (sentence: string) => sentence.toLowerCase();
  const key = (sentence: string) => normalize(sentence.replace(/\.$/, ''));
  const supported = new Set(citations.flatMap(guidanceSentences).map(key).filter(Boolean));

  return draft => [draft.situation, draft.advice, draft.reason].every(field => {
    const claims = guidanceSentences(field);
    return claims.length > 0 && claims.every(claim => supported.has(key(claim)));
  });
}
