// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-43): the privacy check as a stack of layers (specs/PRIVATE_LEARNING.md section 7.1).
// What is real here: the rules, the name and word lists, copied-word and rare-word comparison, the group size, and the rule
// that a layer which cannot run rejects the lesson. What is a STAND-IN: the local detector (OpenMed is not installed yet)
// and the embedding model. These tests prove the plumbing and the fail-closed rule; they do NOT prove that OpenMed or a real
// embedding model catches anything. That needs the measured run recorded in the plan (R1-43 is not ticked on these tests).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import { minPatientsFor, REHEARSAL_MIN_PATIENTS_DEFAULT } from '@/app/lib/learning/limits';
import type { LocalDetector } from '@/app/lib/lessons/detector';
import { checkGroupSize } from '@/app/lib/lessons/groupSize';
import { LAYER_IDS, makePrivacyCheck, runAllLayers, type PrivacyStackContext } from '@/app/lib/lessons/privacyStack';
import { cosine, highestCloseness } from '@/app/lib/lessons/semanticCheck';
import { copiedRuns, rareWords } from '@/app/lib/lessons/sourceComparison';
import { validateDraft, type DraftContext } from '@/app/lib/lessons/validator';
import { buildVocabulary, loadEnglishWords, loadNames } from '@/app/lib/lessons/wordLists';

let env: Review01Env;
beforeAll(() => {
  env = enterTempApp();
});
afterAll(() => env.cleanup());

// ---- stand-ins ----------------------------------------------------------------------------------------------------
const noEntities: LocalDetector = async () => [];
/** A fake embedding that looks only at which of a few concept words are present. Not a language model. */
const CONCEPTS = [['lighthouse', 'beacon'], ['keeper', 'attendant'], ['tower', 'spire'], ['scaffold', 'staging'], ['fell', 'dropped']];
const conceptEmbed = async (text: string) => {
  const lower = text.toLowerCase();
  const present: number[] = CONCEPTS.map(words => (words.some(w => lower.includes(w)) ? 1 : 0));
  return [...present, 0.01];
};

const PUBLISHED = ['Meniscal tear and locked knee: imaging within days improves outcomes.', 'Kanavel signs in flexor tenosynovitis.'];
const SOURCE = 'The lighthouse keeper fell from the tower scaffold and the knee would not straighten after the fall.';

function stack(over: Partial<PrivacyStackContext> = {}): PrivacyStackContext {
  const patients = Array.from({ length: 7 }, (_, i) => ({ patientId: `p${i}`, text: SOURCE }));
  return {
    origin: 'patients',
    names: loadNames(),
    vocabulary: buildVocabulary(PUBLISHED),
    sourceCorrections: patients,
    patientsWithWord: () => 0,
    excludedPatients: new Set(),
    detector: noEntities,
    embed: conceptEmbed,
    maxCloseness: 0.9,
    ...over,
  };
}
const clean = {
  situation: 'A patient with a locked knee after a twisting injury.',
  advice: 'Image the knee within days before assuming a simple sprain.',
  reason: 'A displaced meniscal tear can block extension.',
};

describe('REVIEW_01 R1-43: word lists and the layers one at a time', () => {
  it('the lists load; names and plain English are recognised, and published words join the vocabulary', () => {
    expect(loadNames().has('maria')).toBe(true);
    expect(loadNames().size).toBeGreaterThan(20000);
    expect(loadEnglishWords().has('tendon')).toBe(true);
    const vocabulary = buildVocabulary(PUBLISHED);
    expect(vocabulary.has('kanavel')).toBe(true); // a real medical word that plain English lacks
    expect(loadEnglishWords().has('kanavel')).toBe(false);
  });

  it('L4a: 6 copied words in a row are found, 5 are not, and only positions come back', () => {
    const copied = copiedRuns('The lighthouse keeper fell from the tower today.', SOURCE);
    expect(copied).toHaveLength(1);
    expect(copiedRuns('The lighthouse keeper fell from today.', SOURCE)).toEqual([]);
    expect(Object.keys(copied[0]).sort()).toEqual(['end', 'start']);
  });

  it('L4b: a rare word is found unless the vocabulary has it or 7 patients use it', () => {
    const vocabulary = buildVocabulary(PUBLISHED);
    expect(rareWords('Look for Zorblaxquintet here.', vocabulary, () => 0).length).toBe(1);
    expect(rareWords('Look for Zorblaxquintet here.', vocabulary, () => 7)).toEqual([]);
    expect(rareWords('Look for Zorblaxquintet here.', vocabulary, () => 6).length).toBe(1);
    expect(rareWords('Check Kanavel signs in the finger.', vocabulary, () => 0)).toEqual([]);
  });

  it('L5: needs 7 patients, not counting excluded ones, and none above half of the corrections', () => {
    const corrections = (ids: string[]) => ids.map(patientId => ({ patientId }));
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    expect(checkGroupSize(corrections(seven), new Set())).toEqual({ ok: true });
    expect(checkGroupSize(corrections(seven.slice(0, 6)), new Set())).toMatchObject({ ok: false, code: 'group_too_small' });
    expect(checkGroupSize(corrections(seven), new Set(['g']))).toMatchObject({ ok: false, code: 'group_too_small' });
    expect(checkGroupSize(corrections([...seven, 'a', 'a', 'a', 'a', 'a', 'a']), new Set())).toMatchObject({ ok: false, code: 'one_patient_dominates' });
    expect(checkGroupSize([], new Set())).toMatchObject({ ok: false, code: 'group_too_small' });
  });

  it('meaning check: close wording and rephrased wording both show up as close; unrelated text does not', async () => {
    const same = await highestCloseness(SOURCE, [SOURCE], conceptEmbed);
    const rephrased = await highestCloseness('A beacon attendant dropped from the spire staging.', [SOURCE], conceptEmbed);
    const unrelated = await highestCloseness('Image the knee within days.', [SOURCE], conceptEmbed);
    expect(same).toBeGreaterThan(0.99);
    expect(rephrased).toBeGreaterThan(0.9); // no word in common with SOURCE, same concepts (stand-in embedding)
    expect(unrelated).toBeLessThan(0.2);
    expect(() => cosine([1, 2], [1])).toThrow();
    expect(() => cosine([0, 0], [0, 0])).toThrow();
  });
});

describe('REVIEW_01 R1-43: the whole stack, and what happens when a layer cannot run', () => {
  it('passes a clean general lesson', async () => {
    expect(await makePrivacyCheck(stack())(clean)).toEqual({ ok: true });
  });

  const refused: Array<[string, Partial<PrivacyStackContext>, typeof clean, string, string]> = [
    ['a bare first name (L2 names)', {}, { ...clean, advice: 'Ask Maria about the earlier fall.' }, 'L2', 'name_list'],
    ['a date (L2 rules)', {}, { ...clean, advice: 'Seen on 12/03/2024 and again later.' }, 'L2', 'rule_date_numeric'],
    ['a rare word (L4b)', {}, { ...clean, advice: 'Check the Zorblaxquintet before surgery.' }, 'L4', 'rare_word'],
    ['copied words (L4a)', { vocabulary: buildVocabulary([SOURCE]) }, { ...clean, advice: 'The lighthouse keeper fell from the tower scaffold today.' }, 'L4', 'copied_words'],
    ['a rephrased rare combination (L4c, stand-in embedding)', { vocabulary: buildVocabulary([SOURCE, 'beacon attendant spire staging dropped']) }, { ...clean, advice: 'A beacon attendant dropped from the spire staging and the knee locked.' }, 'L4', 'close_to_source'],
    ['a detector finding (L3, stand-in detector)', { detector: async () => [{ label: 'PERSON', start: 0, end: 4 }] }, clean, 'L3', 'detector_person'],
    ['too few patients (L5)', { sourceCorrections: stack().sourceCorrections.slice(0, 6) }, clean, 'L5', 'group_too_small'],
  ];
  for (const [name, over, input, layer, code] of refused) {
    it(`refuses ${name}`, async () => {
      const verdict = await makePrivacyCheck(stack(over))(input);
      expect(verdict).toMatchObject({ ok: false, layer });
      expect((verdict as { code: string }).code).toContain(code);
    });
  }

  it('lessons from made-up benchmark cases skip the group size but not the word checks (D22)', async () => {
    const benchmark = stack({ origin: 'benchmark', sourceCorrections: [{ patientId: 'case-12', text: SOURCE }] });
    expect(await makePrivacyCheck(benchmark)(clean)).toEqual({ ok: true });
    // The 7-patient escape for rare words does not apply: 99 patients using a word does not make it known.
    const rare = { ...clean, advice: 'Check the Zorblaxquintet before surgery.' };
    expect(await makePrivacyCheck({ ...benchmark, patientsWithWord: () => 99 })(rare)).toMatchObject({ ok: false, code: 'rare_word' });
  });

  it('a layer that cannot run rejects the lesson: detector down, embedding down, no limit set', async () => {
    const down = async () => {
      throw new Error('helper not running');
    };
    expect(await makePrivacyCheck(stack({ detector: down }))(clean)).toEqual({ ok: false, layer: 'L3_detector', code: 'failed_to_run' });
    expect(await makePrivacyCheck(stack({ embed: down }))(clean)).toEqual({ ok: false, layer: 'L4c_meaning', code: 'failed_to_run' });
    expect(await makePrivacyCheck(stack({ maxCloseness: Number.NaN }))(clean)).toEqual({ ok: false, layer: 'L4c_meaning', code: 'failed_to_run' });
    expect(await makePrivacyCheck(stack({ embed: async () => [0, 0, 0] }))(clean)).toMatchObject({ ok: false, code: 'failed_to_run' });
  });

  it('runAllLayers reports every layer separately, so each layer\'s misses can be counted', async () => {
    const result = await runAllLayers(stack(), { ...clean, advice: 'Check the Zorblaxquintet before surgery.' });
    expect(Object.keys(result).sort()).toEqual([...LAYER_IDS].sort());
    expect(result.L4b_rare.ok).toBe(false);
    expect(result.L2_rules.ok).toBe(true); // a layer by itself can miss what another catches
    expect(result.L5_group.ok).toBe(true);
  });

  it('through the format check: a bare name and a rephrased rare fact are refused, a clean lesson passes (closes the R1-42 gap)', async () => {
    const offered = ['pmid_1'];
    const context = (over: Partial<PrivacyStackContext> = {}): DraftContext => ({
      offeredSources: offered,
      sourceExists: id => offered.includes(id),
      privacyCheck: makePrivacyCheck(stack(over)),
    });
    const reply = (advice: string) =>
      JSON.stringify({ body_area: 'knee', subspecialty: 'sports medicine', situation: clean.situation, advice, reason: clean.reason, source: ['pmid_1'], kind: 'clinical' });

    expect(await validateDraft(reply(clean.advice), context())).toMatchObject({ ok: true });
    expect(await validateDraft(reply('Ask Maria about the earlier fall.'), context())).toMatchObject({ ok: false, layer: 'privacy', code: 'L2_name_list' });
    const rare = 'A beacon attendant dropped from the spire staging and the knee locked.';
    expect(await validateDraft(reply(rare), context({ vocabulary: buildVocabulary([SOURCE, rare]) }))).toMatchObject({
      ok: false,
      layer: 'privacy',
      code: 'L4_close_to_source',
    });
  });
});

describe('REVIEW_01 D27: the rehearsal profile relaxes the group size for made-up patients only', () => {
  const made = (n: number, mark: boolean | 'none' = true) =>
    Array.from({ length: n }, (_, i) => (mark === 'none' ? { patientId: `m${i}`, text: SOURCE } : { patientId: `m${i}`, text: SOURCE, madeUp: mark }));

  it('minPatientsFor: always 7 for real, the rehearsal size for made-up, and a bad setting never relaxes it', () => {
    expect(REHEARSAL_MIN_PATIENTS_DEFAULT).toBe(3);
    for (const requested of [undefined, 1, 3, 7, 100]) expect(minPatientsFor(false, requested)).toBe(7);
    expect(minPatientsFor(true)).toBe(3);
    expect(minPatientsFor(true, 1)).toBe(1);
    expect(minPatientsFor(true, 5)).toBe(5);
    for (const bad of [0, -1, 8, 12, 2.5, Number.NaN, Infinity]) expect(minPatientsFor(true, bad)).toBe(7);
  });

  it('3 made-up patients pass the group size, and the same 3 real patients do not', async () => {
    expect(await makePrivacyCheck(stack({ sourceCorrections: made(3) }))(clean)).toEqual({ ok: true });
    expect(await makePrivacyCheck(stack({ sourceCorrections: made(3, false) }))(clean)).toMatchObject({ ok: false, layer: 'L5', code: 'group_too_small' });
    // No mark at all means real.
    expect(await makePrivacyCheck(stack({ sourceCorrections: made(3, 'none') }))(clean)).toMatchObject({ ok: false, code: 'group_too_small' });
  });

  it('one real patient among made-up ones puts the whole lesson on the strict profile', async () => {
    const mixed = [...made(5), { patientId: 'real1', text: SOURCE, madeUp: false }];
    expect(await makePrivacyCheck(stack({ sourceCorrections: mixed }))(clean)).toMatchObject({ ok: false, code: 'group_too_small' }); // 6 patients, needs 7
    const sevenMixed = [...made(6), { patientId: 'real1', text: SOURCE, madeUp: false }];
    expect(await makePrivacyCheck(stack({ sourceCorrections: sevenMixed }))(clean)).toEqual({ ok: true }); // 7 patients: strict is met
  });

  it('the setting cannot relax the rule: too small, too large, not a number, or not the boolean true', async () => {
    const three = made(3);
    expect(await makePrivacyCheck(stack({ sourceCorrections: three, rehearsalMinPatients: 2 }))(clean)).toEqual({ ok: true });
    expect(await makePrivacyCheck(stack({ sourceCorrections: three, rehearsalMinPatients: 4 }))(clean)).toMatchObject({ ok: false, code: 'group_too_small' });
    for (const bad of [0, 12, Number.NaN]) {
      expect(await makePrivacyCheck(stack({ sourceCorrections: three, rehearsalMinPatients: bad }))(clean)).toMatchObject({ ok: false, code: 'group_too_small' });
    }
    const stringMarks = three.map(source => ({ ...source, madeUp: 'true' as unknown as boolean }));
    expect(await makePrivacyCheck(stack({ sourceCorrections: stringMarks }))(clean)).toMatchObject({ ok: false, code: 'group_too_small' });
    expect(await makePrivacyCheck(stack({ sourceCorrections: [] }))(clean)).toMatchObject({ ok: false });
  });

  it('the rare-word rule uses the same profile, and the other layers do not change', async () => {
    const rare = { ...clean, advice: 'Check the Zorblaxquintet before surgery.' };
    const usedByThree = { patientsWithWord: () => 3 };
    expect(await makePrivacyCheck(stack({ sourceCorrections: made(3), ...usedByThree }))(rare)).toEqual({ ok: true }); // 3 patients use it, size 3
    expect(await makePrivacyCheck(stack({ sourceCorrections: made(3, false), ...usedByThree }))(rare)).toMatchObject({ ok: false, code: 'rare_word' });
    // A name, a date and a detector finding are refused in the rehearsal profile exactly as in the strict one.
    const rehearsal = stack({ sourceCorrections: made(3) });
    expect(await makePrivacyCheck(rehearsal)({ ...clean, advice: 'Ask Maria about the earlier fall.' })).toMatchObject({ ok: false, layer: 'L2' });
    expect(await makePrivacyCheck(rehearsal)({ ...clean, advice: 'Seen on 12/03/2024.' })).toMatchObject({ ok: false, layer: 'L2' });
    expect(await makePrivacyCheck({ ...rehearsal, detector: async () => [{ label: 'PERSON', start: 0, end: 1 }] })(clean)).toMatchObject({ ok: false, layer: 'L3' });
  });
});
