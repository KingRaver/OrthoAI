/**
 * Word lists for the privacy check (R1-43). Plain text files in `data/`, read once. See `data/README.md` for where they
 * come from. Server side only (it reads files).
 */

import fs from 'fs';
import path from 'path';

const cache = new Map<string, ReadonlySet<string>>();

function readList(file: string): ReadonlySet<string> {
  const full = path.join(process.cwd(), 'app', 'lib', 'lessons', 'data', file);
  const cached = cache.get(full);
  if (cached) return cached;
  const words = new Set(
    fs
      .readFileSync(full, 'utf8')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
  );
  cache.set(full, words);
  return words;
}

/** First and last names, lowercase (layer L2). */
export const loadNames = (): ReadonlySet<string> => readList('names.txt');

/** Plain English words, lowercase (part of the L4 vocabulary). */
export const loadEnglishWords = (): ReadonlySet<string> => readList('english-words.txt');

const WORD = /[A-Za-z0-9][A-Za-z0-9'-]*/g;

/** Lowercase words of a text, for building a vocabulary or counting. */
export function wordsOf(text: string): string[] {
  return (text.match(WORD) ?? []).map(word => word.toLowerCase());
}

/**
 * The L4 vocabulary: every word in the published records and the benchmark cases the caller passes in, plus plain English.
 * The caller reads the published records (lesson code may not read the patient store).
 */
export function buildVocabulary(publishedTexts: Iterable<string>, english: ReadonlySet<string> = loadEnglishWords()): Set<string> {
  const vocabulary = new Set<string>(english);
  for (const text of publishedTexts) for (const word of wordsOf(text)) vocabulary.add(word);
  return vocabulary;
}
