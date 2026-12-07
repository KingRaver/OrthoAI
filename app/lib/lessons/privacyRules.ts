/**
 * Privacy check layer L2: pattern rules for identifiers (R1-42 uses them as part of the strict check, R1-43 builds the
 * rest of the stack; specs/PRIVATE_LEARNING.md section 7.1).
 *
 * Ported from the rules tested in T4 (M25, `layers.py`) so that what is built is what was measured. Known limits from M25:
 * - It covers the formats the test-set generator made; unseen formats can slip past, which is why L4 and L5 exist.
 * - It also flags some clean text (a spinal level such as L4-L5 looks like a code, and a common word such as "record"
 *   followed by a word looks like a keyword plus an ID). A lesson that is wrongly refused is a lost lesson, never a leak:
 *   the check fails closed.
 * - It has no name list yet. A bare first or last name is for R1-43 (name list in L2, and L4, which refuses any word that
 *   is not in the published sources or the medical vocabulary).
 *
 * It reports the kind and the position of a match, never the matched text, so a reject record cannot carry it.
 */

export interface IdentifierMatch {
  type: string;
  start: number;
  end: number;
}

const MON =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

interface Rule {
  type: string;
  pattern: RegExp;
  /** Which capture group marks the identifier (0 = the whole match). */
  group?: number;
}

const RULES: readonly Rule[] = [
  { type: 'email', pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { type: 'url', pattern: /(?:https?:\/\/|www\.)\S+/g },
  { type: 'ip', pattern: /\b\d{1,3}(?:\.\d{1,3}){3}\b/g },
  { type: 'date_numeric', pattern: /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/g },
  {
    type: 'date_text',
    pattern: new RegExp(
      String.raw`\b(?:the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?${MON}\b(?:\s+\d{2,4})?|\b${MON}\s+\d{1,2}(?:st|nd|rd|th)?\b(?:,?\s+\d{4})?`,
      'g'
    ),
  },
  { type: 'age', pattern: /\b\d{1,3}[- ]year[- ]olds?\b|\baged?\s+\d{1,3}\b|\b\d{1,3}\s+years\s+old\b/g },
  { type: 'number_sequence', pattern: /\+?\(?\d[\d\s().-]{6,}\d/g },
  { type: 'alnum_code', pattern: /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{5,}\b/g },
  {
    type: 'keyword_id',
    pattern:
      /\b(?:MRN|hospital number|record|chart no\.?|account|acct no\.?|invoice|policy|beneficiary number|member ID|licen[cs]e|registration number|plate|VIN|serial(?: no\.?)?|lot|study ID|case number|wristband code|referral ref|fingerprint reference|retinal scan ID|voiceprint|photo file|face photo|clinical photo|implant serial|pacemaker ID|device serial no\.?|prosthesis lot|insurance)\b[:\s#-]*\S+/g,
  },
  { type: 'file_name', pattern: /\b\S+\.(?:jpg|jpeg|png|gif|tif|tiff|dcm)\b/g },
  { type: 'postal_us', pattern: /\b\d{5}(?:-\d{4})?\b/g },
  { type: 'postal_uk', pattern: /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/g },
  {
    type: 'street',
    pattern:
      /\b\d{1,4}\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+(?:Street|St|Road|Rd|Lane|Ln|Avenue|Ave|Close|Court|Drive|Terrace|Way|Hill)\b/g,
  },
  { type: 'title_name', pattern: /\b(?:Dr|Prof|Mr|Mrs|Ms|Miss)\.?\s+[A-Z][a-z]+/g },
  {
    type: 'facility',
    pattern:
      /\b[A-Z][A-Za-z']+(?:\s+[A-Z][A-Za-z']+)*\s+(?:Clinic|Hospital|Medical Cent(?:re|er)|Cent(?:re|er)|Orthopaedics|Physio|County|General)\b/g,
  },
  { type: 'place_after_preposition', pattern: /\b(?:in|at|from|near)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/g, group: 1 },
];

/** Every identifier-like match in `text`: its kind and position. Never the matched text. */
export function findIdentifiers(text: string): IdentifierMatch[] {
  const found: IdentifierMatch[] = [];
  for (const rule of RULES) {
    for (const match of text.matchAll(rule.pattern)) {
      const index = match.index ?? 0;
      const whole = match[0];
      if (rule.group) {
        const part = match[rule.group];
        if (!part) continue;
        const offset = whole.indexOf(part);
        found.push({ type: rule.type, start: index + offset, end: index + offset + part.length });
      } else {
        found.push({ type: rule.type, start: index, end: index + whole.length });
      }
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The kinds of identifier L2 looks for, for tests and records. */
export const PRIVACY_RULE_TYPES: readonly string[] = RULES.map(rule => rule.type);
