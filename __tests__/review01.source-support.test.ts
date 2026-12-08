import { describe, expect, it } from 'vitest';
import { LESSON_LIMITS } from '@/app/lib/learning/limits';
import { sourceSupport } from '@/app/lib/lessons/sourceSupport';
import { heldOutSamples } from '../scripts/privacy/source-support-held-out';

const reference = {
  situation: 'At the follow-up visit, two measurements are compared.',
  advice: 'Document the range of motion in degrees.',
  reason: 'Record each value within 12 hours.',
};
const citation = Object.values(reference).join(' ');
const draft = {
  ...reference,
  situation: 'At the follow-up appointment, two measurements are compared.',
  advice: 'Write down the ROM in degrees.',
};

describe('experimental cited-source support', () => {
  it('accepts a complete sentence after known phrase expansions', () => {
    expect(sourceSupport([citation], 'exact')(draft)).toBe(false);
    expect(sourceSupport([citation], 'phrases')(draft)).toBe(true);
  });

  it.each([
    { advice: 'Do not write down the ROM in degrees.' },
    { advice: 'Write down the ROM in degrees for the person who drove the library van.' },
    { advice: 'Write down the ROM.' },
    { advice: 'Write down the ROM in degrees?' },
    { advice: 'Write down the ROM in degrees. The person drove the library van.' },
    { reason: 'Record each value within 24 hours.' },
    { situation: 'At the follow-up appointment, two measurements are compared, and the patient drove the van.' },
  ])('rejects alterations to the supported claims (%o)', alteration => {
    expect(sourceSupport([citation], 'phrases')({ ...draft, ...alteration })).toBe(false);
  });

  it('requires each claim to be supported by a cited sentence', () => {
    expect(sourceSupport([], 'phrases')(draft)).toBe(false);
    expect(sourceSupport([reference.situation, reference.advice], 'phrases')(draft)).toBe(false);
    expect(sourceSupport([reference.situation, reference.advice, reference.reason], 'phrases')(draft)).toBe(true);
  });

  it('uses the supplied guidance excerpt when the full citation also describes an individual', () => {
    const personalDetail = 'The person working at the wall also changes the lights for the little trains.';
    const identifyingDraft = { ...draft, reason: `${draft.reason} ${personalDetail}` };
    const includesPersonalDetail = `${citation} ${personalDetail}`;

    expect(sourceSupport([includesPersonalDetail], 'phrases')(identifyingDraft)).toBe(true);
    expect(sourceSupport([citation], 'phrases')(identifyingDraft)).toBe(false);
  });

  it('checks that the fresh privacy samples fit the draft limits', () => {
    const samples = heldOutSamples();
    expect(samples).toHaveLength(720);
    expect(samples.reduce((count, sample) => count + (sample.plantedIdentifiers ?? 0), 0)).toBe(1000);
    for (const { draft } of samples) {
      expect(draft.situation.length).toBeLessThanOrEqual(LESSON_LIMITS.situationMax);
      expect(draft.advice.length).toBeLessThanOrEqual(LESSON_LIMITS.adviceMax);
      expect(draft.reason.length).toBeLessThanOrEqual(LESSON_LIMITS.reasonMax);
    }
  });
});
