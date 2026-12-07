/**
 * Privacy check layer L4: compare a lesson with the source corrections and the published sources (R1-43,
 * specs/PRIVATE_LEARNING.md section 7.1). It does not depend on a detector recognising an identifier: a rare word cannot pass.
 *
 * (a) Copied words: a run of 6 or more consecutive words of the lesson also appears in a source correction.
 * (b) Rare words: a word of the lesson that is not in the vocabulary (published records, benchmark cases, plain English)
 *     and appears in fewer than 7 patients' text.
 * Results are positions only, never the text.
 */

import { MIN_PATIENTS_FOR_SHARED_LEARNING } from '@/app/lib/learning/limits';

export interface Span {
  start: number;
  end: number;
}

interface Word extends Span {
  word: string;
}

const WORD = /[A-Za-z0-9][A-Za-z0-9'-]*/g;

function wordsWithPositions(text: string): Word[] {
  return [...text.matchAll(WORD)].map(match => ({
    word: match[0].toLowerCase(),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

/** Runs of `runLength` or more consecutive lesson words that also appear, in the same order, in `sourceText`. */
export function copiedRuns(lessonText: string, sourceText: string, runLength = 6): Span[] {
  const source = wordsWithPositions(sourceText).map(w => w.word);
  const grams = new Set<string>();
  for (let i = 0; i + runLength <= source.length; i += 1) grams.add(source.slice(i, i + runLength).join('\u0001'));
  const lesson = wordsWithPositions(lessonText);
  const spans: Span[] = [];
  for (let i = 0; i + runLength <= lesson.length; i += 1) {
    if (grams.has(lesson.slice(i, i + runLength).map(w => w.word).join('\u0001'))) {
      const span = { start: lesson[i].start, end: lesson[i + runLength - 1].end };
      const last = spans[spans.length - 1];
      // Overlapping runs are one longer run.
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
      else spans.push(span);
    }
  }
  return spans;
}

const ENDINGS = ['s', 'es', 'ed', 'd', 'ing', 'ly', 'er', 'ers', 'ness', 'al', 'ally', 'ment', 'ments', 'tion', 'ions', 'ion'];

/**
 * True if the word, or the word with a common ending removed, is in the vocabulary. The plain English list holds base forms
 * only ("twist" but not "twisting"), which made ordinary words look rare. Hyphenated words are known if every part is, and a
 * possessive is known if its base is. This is a change from the rule measured in T4 (M25): its effect on false rejections and
 * on leaks is measured again in the R1-43 test set.
 */
export function isKnownWord(word: string, vocabulary: ReadonlySet<string>): boolean {
  const w = word.toLowerCase().replace(/'s$/, '');
  if (vocabulary.has(w)) return true;
  if (w.includes('-')) return w.split('-').filter(Boolean).every(part => isKnownWord(part, vocabulary));
  for (const ending of ENDINGS) {
    if (w.length > ending.length + 2 && w.endsWith(ending)) {
      const base = w.slice(0, -ending.length);
      if (vocabulary.has(base) || vocabulary.has(base + 'e') || (base.length > 2 && base[base.length - 1] === base[base.length - 2] && vocabulary.has(base.slice(0, -1)))) {
        return true;
      }
    }
  }
  if (w.endsWith('ies') && w.length > 4 && vocabulary.has(w.slice(0, -3) + 'y')) return true;
  return false;
}

/** Words of the lesson that are not in the vocabulary and are found in fewer than `minPatients` patients' text. */
export function rareWords(
  lessonText: string,
  vocabulary: ReadonlySet<string>,
  patientsWithWord: (word: string) => number,
  minPatients = MIN_PATIENTS_FOR_SHARED_LEARNING
): Span[] {
  return wordsWithPositions(lessonText)
    .filter(({ word }) => !isKnownWord(word, vocabulary) && patientsWithWord(word) < minPatients)
    .map(({ start, end }) => ({ start, end }));
}
