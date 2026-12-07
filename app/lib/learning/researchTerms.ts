/**
 * Research mode and the knowledge search send text to PubMed and Cochrane (R1-51, D14, Q12). Before anything leaves this computer,
 * the question is cut down to its medical terms, and nothing is sent unless the operator approved sending those terms.
 *
 * A term is kept only if it is a word of 4 or more letters that the app's own published records use at least 3 times (so it is a
 * medical or clinical word, not something only one patient's chat would contain); it is not a stop word; it is not a capitalised
 * name from the name list (unless the records use it very often, like "Achilles"); and the joined terms pass the identifier rules.
 * Numbers, dates, ages and codes cannot survive: only letters are kept. If anything cannot be checked, no term is returned and
 * the search stays local. Results are terms only; the original text is never returned or logged.
 */

import { getStorage } from '@/app/lib/memory';
import { findIdentifiers } from '@/app/lib/lessons/privacyRules';
import { loadNames, wordsOf } from '@/app/lib/lessons/wordLists';

const STOP = new Set(
  'about after again also another because been before being between both could does during each from have into just like more most much only other over same should some such than that their them then there these they this those through under until very were what when where which while with would your patient patients please'.split(' ')
);

const MIN_RECORDS_USING = 3;
const KNOWN_NAME_BUT_MEDICAL = 20;
const MAX_TERMS = 8;

let cache: { key: string; counts: Map<string, number> } | null = null;

/** How many published records use each word (title and abstract). Cached until the number of records changes. */
function recordCounts(): Map<string, number> {
  const db = getStorage().getDatabase();
  const rows = db.prepare(`SELECT title, abstract_text, updated_at FROM knowledge_evidence`).all() as Array<{ title: string; abstract_text: string | null; updated_at: string }>;
  const key = `${rows.length}:${rows.reduce((latest, row) => (row.updated_at > latest ? row.updated_at : latest), '')}`;
  if (cache?.key === key) return cache.counts;
  const counts = new Map<string, number>();
  for (const row of rows) for (const word of new Set(wordsOf(`${row.title} ${row.abstract_text ?? ''}`))) counts.set(word, (counts.get(word) ?? 0) + 1);
  cache = { key, counts };
  return counts;
}

/** The medical terms of a text, at most 8, in the order they appear. Empty if there are none or the check cannot run. */
export function proposeRemoteTerms(text: string): string[] {
  try {
    const counts = recordCounts();
    const names = loadNames();
    const terms: string[] = [];
    for (const match of text.matchAll(/[A-Za-z][A-Za-z'-]*/g)) {
      const raw = match[0];
      const word = raw.toLowerCase().replace(/'s$/, '');
      if (word.length < 4 || STOP.has(word) || terms.includes(word)) continue;
      const used = counts.get(word) ?? 0;
      if (used < MIN_RECORDS_USING) continue;
      if (names.has(word) && /^[A-Z]/.test(raw) && used < KNOWN_NAME_BUT_MEDICAL) continue;
      terms.push(word);
      if (terms.length >= MAX_TERMS) break;
    }
    return findIdentifiers(terms.join(' ')).length > 0 ? [] : terms;
  } catch {
    return [];
  }
}

export interface RemoteDecision {
  /** The terms that may leave, if approved. */
  terms: string[];
  /** The query to send: the terms only. Empty when nothing may be sent. */
  remoteQuery: string;
  /** True only when the operator approved and there are terms to send. */
  send: boolean;
  needsApproval: boolean;
}

/** One decision for every path that can send text out. Nothing is sent without approval, and only the terms are ever sent. */
export function decideRemote(text: string, approved: boolean): RemoteDecision {
  const terms = proposeRemoteTerms(text);
  const send = approved && terms.length > 0;
  return { terms, remoteQuery: send ? terms.join(' ') : '', send, needsApproval: !approved && terms.length > 0 };
}
