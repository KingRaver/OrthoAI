/**
 * The privacy check as one stack of layers (R1-43, specs/PRIVATE_LEARNING.md section 7.1):
 *   L2 rules     pattern rules for identifiers, and a name list
 *   L3 detector  a local de-identification tool
 *   L4 sources   (a) copied runs of words, (b) rare words, (c) meaning too close to a source correction
 *   L5 group     at least 7 different patients of one user, none supplying more than half
 * (L1, the format, is `validator.ts`.)
 *
 * Every layer must pass. A layer that cannot run rejects the lesson: it is never passed, never skipped.
 * Lessons drawn only from made-up benchmark cases (D22) skip L5, and every content word must be in the vocabulary.
 * Results carry a layer and a short code only, never text.
 */

import { minPatientsFor } from '@/app/lib/learning/limits';
import type { LocalDetector } from './detector';
import { labelCode } from './detector';
import { checkGroupSize } from './groupSize';
import { findIdentifiers } from './privacyRules';
import { highestCloseness, type Embed } from './semanticCheck';
import { copiedRuns, rareWords } from './sourceComparison';
import type { PrivacyInput, PrivacyVerdict } from './validator';

export interface PrivacyStackContext {
  /** `patients`: drawn from patients' corrections (D11 applies). `benchmark`: drawn only from made-up cases (D22). */
  origin: 'patients' | 'benchmark';
  /** Lowercase first and last names (L2). */
  names: ReadonlySet<string>;
  /** Published records, benchmark cases and plain English (L4). */
  vocabulary: ReadonlySet<string>;
  /**
   * The corrections (or benchmark cases) the lesson was drafted from. `madeUp: true` only for a patient explicitly marked
   * made-up; a missing mark means real (D27).
   */
  sourceCorrections: ReadonlyArray<{ patientId: string; text: string; madeUp?: boolean }>;
  /** How many different patients of this user have this word in their text (L4). */
  patientsWithWord: (word: string) => number;
  /** Patients switched out of learning (D18). They do not count toward 7. */
  excludedPatients: ReadonlySet<string>;
  detector: LocalDetector;
  /** For the meaning check, if it is on. */
  embed?: Embed;
  /** Group size for the rehearsal profile (D27). Used only when every source is made-up; otherwise 7. */
  rehearsalMinPatients?: number;
  /**
   * Highest closeness to a source correction that is still allowed, 0 to 1. `null` switches the meaning check off. M29 (2026-12-07)
   * found that no limit separates rephrased rare facts from good lessons, so it is off until something replaces it; a number that
   * is not a number (NaN) still rejects, because a check that is on and cannot run never passes.
   */
  maxCloseness: number | null;
}

export type LayerId = 'L2_rules' | 'L2_names' | 'L3_detector' | 'L4a_copied' | 'L4b_rare' | 'L4c_meaning' | 'L5_group';
export const LAYER_IDS: readonly LayerId[] = ['L2_rules', 'L2_names', 'L3_detector', 'L4a_copied', 'L4b_rare', 'L4c_meaning', 'L5_group'];

/** 7 for anything touched by a real patient; the rehearsal size only when every source is explicitly made-up (D27). */
export const groupSizeFor = (ctx: PrivacyStackContext): number =>
  minPatientsFor(ctx.sourceCorrections.length > 0 && ctx.sourceCorrections.every(source => source.madeUp === true), ctx.rehearsalMinPatients);

const textOf = (input: PrivacyInput) => `${input.situation}\n${input.advice}\n${input.reason}`;
const reject = (layer: string, code: string): PrivacyVerdict => ({ ok: false, layer, code });
const PASS: PrivacyVerdict = { ok: true };

/** One layer by itself. May throw if the layer cannot run. */
async function runLayer(id: LayerId, ctx: PrivacyStackContext, input: PrivacyInput): Promise<PrivacyVerdict> {
  const text = textOf(input);
  switch (id) {
    case 'L2_rules': {
      const hit = findIdentifiers(text)[0];
      return hit ? reject('L2', `rule_${hit.type}`) : PASS;
    }
    case 'L2_names': {
      for (const match of text.matchAll(/\b[A-Z][a-z]{2,}\b/g)) {
        if (ctx.names.has(match[0].toLowerCase())) return reject('L2', 'name_list');
      }
      return PASS;
    }
    case 'L3_detector': {
      const entities = await ctx.detector(text);
      return entities.length > 0 ? reject('L3', `detector_${labelCode(entities[0].label)}`) : PASS;
    }
    case 'L4a_copied': {
      return ctx.sourceCorrections.some(source => copiedRuns(text, source.text).length > 0) ? reject('L4', 'copied_words') : PASS;
    }
    case 'L4b_rare': {
      const count = ctx.origin === 'benchmark' ? () => 0 : ctx.patientsWithWord;
      return rareWords(text, ctx.vocabulary, count, groupSizeFor(ctx)).length > 0 ? reject('L4', 'rare_word') : PASS;
    }
    case 'L4c_meaning': {
      if (ctx.maxCloseness === null) return PASS; // switched off (M29)
      if (!Number.isFinite(ctx.maxCloseness) || !ctx.embed) throw new Error('The meaning check is on but cannot run.');
      const closeness = await highestCloseness(text, ctx.sourceCorrections.map(s => s.text), ctx.embed);
      return closeness >= ctx.maxCloseness ? reject('L4', 'close_to_source') : PASS;
    }
    case 'L5_group': {
      if (ctx.origin === 'benchmark') return PASS; // D22
      const verdict = checkGroupSize(ctx.sourceCorrections, ctx.excludedPatients, groupSizeFor(ctx));
      return verdict.ok ? PASS : reject(verdict.layer, verdict.code);
    }
  }
}

/**
 * Every layer on one draft, none skipped, for measuring each layer's miss rate (R1-43, R1-49). A layer that cannot run
 * is reported as a rejection with the code `failed_to_run`.
 */
export async function runAllLayers(ctx: PrivacyStackContext, input: PrivacyInput): Promise<Record<LayerId, PrivacyVerdict>> {
  const out = {} as Record<LayerId, PrivacyVerdict>;
  for (const id of LAYER_IDS) {
    try {
      out[id] = await runLayer(id, ctx, input);
    } catch {
      out[id] = reject(id, 'failed_to_run');
    }
  }
  return out;
}

/** The privacy check for `validateDraft`: the first layer that refuses, or one that cannot run, rejects the lesson. */
export function makePrivacyCheck(ctx: PrivacyStackContext): (input: PrivacyInput) => Promise<PrivacyVerdict> {
  return async input => {
    for (const id of LAYER_IDS) {
      let verdict: PrivacyVerdict;
      try {
        verdict = await runLayer(id, ctx, input);
      } catch {
        return reject(id, 'failed_to_run');
      }
      if (!verdict.ok) return verdict;
    }
    return PASS;
  };
}
