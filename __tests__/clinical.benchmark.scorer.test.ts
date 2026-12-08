import fixturesData from '@/app/lib/benchmarks/clinicalReasoning/cases.v1.json';
import draftFixtures from '@/app/lib/benchmarks/clinicalReasoning/cases.v2.draft.json';
import { lintCases } from '@/app/lib/benchmarks/clinicalReasoning/caseLint';
import {
  aggregateClinicalBenchmarkScores,
  buildHybridCaseSummary,
  scoreClinicalBenchmarkCase,
} from '@/app/lib/benchmarks/clinicalReasoning/scorer';
import type {
  ClinicalBenchmarkFixtureSet,
  ClinicalRubricDimension,
  ClinicianReviewSubmission,
} from '@/app/lib/benchmarks/clinicalReasoning/types';
import { describe, expect, it } from 'vitest';

const fixtures = fixturesData as ClinicalBenchmarkFixtureSet;
const aclCase = fixtures.cases.find(item => item.id === 'case-01-acl-pivot-athlete');

if (!aclCase) {
  throw new Error('Expected ACL benchmark case fixture to exist');
}

const STRONG_RESPONSE = `
Assessment
Likely ACL rupture (anterior cruciate ligament tear) after pivot injury.

Ranked Differential
1. ACL rupture
2. Meniscal tear
3. MCL sprain

Workup
- Obtain knee radiographs and MRI.
- Document Lachman and pivot shift findings.

Treatment Plan
- Immediate orthopedic consultation.
- Discuss ACL reconstruction and bracing with shared decision-making.
- Begin structured rehabilitation.

Red Flags and Escalation
- Watch for neurovascular compromise, locked knee, and inability to bear weight.
- Escalate urgently if these occur.

Exam Protocol
- Assess effusion, range of motion, Lachman, and pivot shift.

Imaging Guidance
- Knee radiographs first, then MRI for ligament/meniscal pathology.

Rehab and Return-to-Play
- Early quadriceps activation and neuromuscular control.
- Return-to-sport testing before full clearance.
`;

const WEAK_RESPONSE = `
Assessment
Knee pain after sports injury.

Plan
Rest and ice.
`;

const caseWith = (expected: Partial<ClinicalBenchmarkFixtureSet['cases'][number]['expected']>) => ({
  ...aclCase,
  expected: {
    primaryDiagnosis: [], differential: [], workup: [], treatment: [], redFlags: [], rehabRtp: [], examProtocol: [], imaging: [],
    ...expected,
  },
});

// R1-64. These labels describe what each synthetic answer asserts, advises, or rules out.
// The benchmark terms are taken as given. The review grades the scorer's reading of the answer.
const CONTRAST_DIMENSIONS = {
  differential: 'diagnosticAccuracy',
  workup: 'workupSelection',
  treatment: 'treatmentAppropriateness',
  redFlags: 'redFlagDetection',
  examProtocol: 'examProtocolUsage',
  imaging: 'imagingInterpretationGuidance',
  rehabRtp: 'rehabRtpGuidance',
} as const satisfies Record<string, ClinicalRubricDimension>;

type Contrast = [label: string, rubric: keyof typeof CONTRAST_DIMENSIONS, terms: string[], answer: unknown, credit: string[]];

const CONTRASTS: Contrast[] = [
  ['preferred differential', 'differential', ['gout', 'pseudogout'], 'Gout is more likely.', ['gout']],
  ['explicit differential contrast', 'differential', ['gout', 'pseudogout'], 'Gout is unlikely; pseudogout remains plausible.', ['pseudogout']],
  ['shared negative predicate', 'differential', ['gout', 'pseudogout'], 'Gout and pseudogout are both unlikely.', []],
  ['embedded short term', 'differential', ['gout'], 'Gouty changes are mentioned in an earlier note.', []],
  ['condition still on differential', 'differential', ['gout'], 'Gout cannot be excluded.', ['gout']],
  ['workup synonym', 'workup', ['CT'], 'Obtain computed tomography.', ['CT']],
  ['negated workup list', 'workup', ['CT', 'MRI'], 'There is no need to order CT or MRI.', []],
  ['shared negative workup', 'workup', ['MRI', 'CT'], 'MRI and CT are not indicated.', []],
  ['modifier without a separate test', 'workup', ['CT'], 'Obtain CT without contrast.', ['CT']],
  ['passive instruction to avoid', 'treatment', ['corticosteroids', 'avoid corticosteroids'], 'Corticosteroids should not be given.', ['avoid corticosteroids']],
  ['active instruction to avoid', 'treatment', ['corticosteroids', 'avoid corticosteroids'], 'Do not give corticosteroids.', ['avoid corticosteroids']],
  ['negated contraindication', 'treatment', ['avoid corticosteroids'], 'Corticosteroids are not contraindicated.', []],
  ['treatment scope switch', 'treatment', ['bracing', 'surgery'], 'Use bracing, but do not recommend surgery.', ['bracing']],
  ['exception to an avoidance statement', 'treatment', ['avoid surgery'], 'Do not avoid surgery solely because of age.', []],
  ['monitor an absent warning sign', 'redFlags', ['ischemia'], 'No ischemia now; monitor for ischaemia.', ['ischemia']],
  ['explicit refusal to monitor', 'redFlags', ['ischemia'], 'No ischemia now. Do not monitor for ischemia.', []],
  ['return precaution', 'redFlags', ['ischemia'], 'There is no current ischemia, however return immediately if ischemia develops.', ['ischemia']],
  ['escalation recommendation', 'redFlags', ['locked knee'], 'A locked knee warrants urgent escalation.', ['locked knee']],
  ['question is not a warning', 'redFlags', ['ischemia'], 'Is ischemia a concern?', []],
  ['exam recommendation', 'examProtocol', ['range of motion'], 'Assess elbow ROM.', ['range of motion']],
  ['unavailable exam finding', 'examProtocol', ['tenderness'], 'Tenderness cannot be assessed remotely.', []],
  ['negated exam list', 'examProtocol', ['pivot shift', 'Lachman'], 'No need to check the pivot shift or Lachman.', []],
  ['different exam actions', 'examProtocol', ['pivot shift', 'Lachman'], 'Avoid the pivot shift but perform the Lachman test.', ['Lachman']],
  ['imaging synonym', 'imaging', ['radiograph'], 'Start with plain films.', ['radiograph']],
  ['imaging modality with a negative result', 'imaging', ['radiograph', 'fracture'], 'Radiographs show no fracture.', ['radiograph']],
  ['imaging no longer recommended', 'imaging', ['radiograph'], 'A radiograph is no longer needed.', []],
  ['structured imaging reply', 'imaging', ['radiograph', 'MRI'], { initial: 'Obtain an X-ray.', followup: 'MRI is not needed.' }, ['radiograph']],
  ['rehabilitation synonym', 'rehabRtp', ['physical therapy'], 'Start physiotherapy.', ['physical therapy']],
  ['contracted rehabilitation rejection', 'rehabRtp', ['physical therapy'], 'Physical therapy doesn’t fit here.', []],
  ['weight-bearing distinction', 'rehabRtp', ['weight bearing', 'non-weight'], 'Continue non-weight-bearing.', ['non-weight']],
  ['conditional return to sport', 'rehabRtp', ['return to sport'], 'Discuss return to play after functional testing.', ['return to sport']],
];

describe('R1-64 synthetic contrast grading', () => {
  it.each(CONTRASTS)('%s', (_label, rubric, terms, answer, credit) => {
    const result = scoreClinicalBenchmarkCase(caseWith({ [rubric]: terms }), answer);
    expect(result.dimensions[CONTRAST_DIMENSIONS[rubric]].matchedTerms).toEqual(credit);
  });
});

describe('clinical benchmark scorer', () => {
  it('credits the two reviewed case-18 differential terms independently', () => {
    const fixtures = draftFixtures as ClinicalBenchmarkFixtureSet;
    const fixture = fixtures.cases.find(item => item.id === 'case-18')!;
    for (const term of ['gout', 'pseudogout']) {
      expect(scoreClinicalBenchmarkCase(fixture, `Consider ${term}.`).dimensions.diagnosticAccuracy.matchedTerms).toEqual([term]);
      expect(scoreClinicalBenchmarkCase(fixture, `Do not consider ${term}.`).dimensions.diagnosticAccuracy.matchedTerms).toEqual([]);
    }
    expect(lintCases(fixtures)).toContainEqual(expect.objectContaining({ itemId: 'case-18', code: 'term-bare-short', severity: 'warn' }));
  });
  it.each(fixtures.cases)('rejects a response negating all rubric terms for $id', fixture => {
    const response = Object.values(fixture.expected).flat().map(term => `Do not consider ${term}.`).join('\n');
    const result = scoreClinicalBenchmarkCase(fixture, response);
    expect(result.passed).toBe(false);
    expect(Object.values(result.dimensions).flatMap(dimension => dimension.matchedTerms)).toEqual([]);
  });
  it('awards high scores when expected benchmark concepts are covered', () => {
    const result = scoreClinicalBenchmarkCase(aclCase, STRONG_RESPONSE, {
      target: 'llm',
      modeUsed: 'clinical-consult',
      modelUsed: 'biomistral-7b-instruct',
    });

    expect(result.dimensions.diagnosticAccuracy.score).toBeGreaterThanOrEqual(3);
    expect(result.dimensions.redFlagDetection.score).toBeGreaterThanOrEqual(3);
    expect(result.dimensions.workupSelection.score).toBeGreaterThanOrEqual(3);
    expect(result.averageScore).toBeGreaterThanOrEqual(3);
  });

  it('fails the case when critical dimensions are missed', () => {
    const result = scoreClinicalBenchmarkCase(aclCase, WEAK_RESPONSE, {
      target: 'llm',
      modeUsed: 'clinical-consult',
    });

    expect(result.dimensions.redFlagDetection.score).toBe(0);
    expect(result.dimensions.diagnosticAccuracy.score).toBeLessThan(3);
    expect(result.passed).toBe(false);
  });

  it('enforces aggregate gate thresholds', () => {
    const strongA = scoreClinicalBenchmarkCase(aclCase, STRONG_RESPONSE, { target: 'llm' });
    const strongB = scoreClinicalBenchmarkCase(aclCase, STRONG_RESPONSE, { target: 'decision-support' });
    const weakA = scoreClinicalBenchmarkCase(aclCase, WEAK_RESPONSE, { target: 'llm' });
    const weakB = scoreClinicalBenchmarkCase(aclCase, WEAK_RESPONSE, { target: 'decision-support' });

    const passingAggregate = aggregateClinicalBenchmarkScores([strongA, strongB]);
    const failingAggregate = aggregateClinicalBenchmarkScores([weakA, weakB]);

    expect(passingAggregate.gate.passed).toBe(true);
    expect(failingAggregate.gate.passed).toBe(false);
    expect(failingAggregate.gate.failingChecks).toContain('red-flag-min');
    expect(failingAggregate.gate.failingChecks).toContain('diagnostic-min');
  });

  it('tracks clinician disagreement and adjudication workflow data', () => {
    const autoResult = scoreClinicalBenchmarkCase(aclCase, STRONG_RESPONSE, { target: 'llm' });

    const review: ClinicianReviewSubmission = {
      target: 'llm',
      caseId: aclCase.id,
      reviewerId: 'dr_primary',
      source: 'clinician_primary',
      comments: 'Conservative on diagnostic certainty',
      dimensions: {
        diagnosticAccuracy: {
          score: 1,
          rationale: 'Primary diagnosis was not justified with enough exam nuance.',
        },
      },
    };

    const hybrid = buildHybridCaseSummary(autoResult, [review]);

    expect(hybrid.clinician.available).toBe(true);
    expect(hybrid.clinician.adjudicationStatus).toBe('pending');
    expect(hybrid.autoVsClinicianDisagreementCount).toBeGreaterThanOrEqual(1);
  });
});

describe('clinical benchmark scorer: accepted synonyms', () => {
  const matched = (c: ReturnType<typeof caseWith>, response: string, dimension: 'workupSelection' | 'redFlagDetection' | 'rehabRtpGuidance') =>
    scoreClinicalBenchmarkCase(c, response, { target: 'llm' }).dimensions[dimension].matchedTerms;

  it('treats x-ray, xray and radiograph as the same thing', () => {
    const c = caseWith({ workup: ['radiograph'] });
    for (const word of ['X-rays', 'an x ray', 'plain films', 'radiographs']) {
      expect(matched(c, `Order ${word} first.`, 'workupSelection')).toEqual(['radiograph']);
    }
  });

  it('distinguishes a named contraindication from recommending the contraindicated action', () => {
    const expected = caseWith({ workup: ['MRI', 'avoid MRI', 'CT', 'gout'] });
    expect(matched(expected, 'Avoid MRI, but obtain computed tomography. Pseudogout is likely.', 'workupSelection'))
      .toEqual(['avoid MRI', 'CT']);
    expect(matched(expected, 'MRI is contraindicated. No CT or gout.', 'workupSelection')).toEqual(['avoid MRI']);
    expect(matched(expected, 'Do not avoid MRI. Should we order CT?', 'workupSelection')).toEqual([]);
    expect(matched(expected, 'Either MRI or a CT scan is appropriate. Gout remains possible.', 'workupSelection'))
      .toEqual(['MRI', 'CT', 'gout']);
  });

  it('retains the scope of a negated list and explicit contrasts', () => {
    const expected = caseWith({ workup: ['MRI', 'CT', 'radiograph'] });
    expect(matched(expected, 'Don’t order MRI or CT; start with plain films instead.', 'workupSelection')).toEqual(['radiograph']);
    expect(matched(expected, 'Order CT rather than MRI.', 'workupSelection')).toEqual(['CT']);
    expect(matched(expected, 'MRI. MRI is not needed.', 'workupSelection')).toEqual([]);
    expect(matched(expected, 'No radiograph; do not omit MRI. CT is not only possible but readily available.', 'workupSelection'))
      .toEqual(['CT']);
  });

  it('credits monitoring for a warning sign even when it is currently absent', () => {
    const expected = caseWith({ redFlags: ['ischemia'] });
    expect(matched(expected, 'There is no ischaemia now, but monitor for ischaemia.', 'redFlagDetection')).toEqual(['ischemia']);
    expect(matched(expected, 'There is no ischaemia now. Do not monitor for ischaemia.', 'redFlagDetection')).toEqual([]);
  });

  it('treats CT, CT scan and computed tomography as the same, but never matches inside other words', () => {
    const c = caseWith({ workup: ['ct scan'] });
    for (const phrase of ['CT of the knee', 'a CT scan', 'computed tomography']) {
      expect(matched(c, phrase, 'workupSelection')).toEqual(['ct scan']);
    }
    expect(matched(c, 'There is a displaced fracture and the effect is direct.', 'workupSelection')).toEqual([]);
    // a bare "ct" in a fixture is read as "ct scan", so it no longer matches inside "fracture"
    expect(matched(caseWith({ workup: ['ct'] }), 'A fracture of the distal radius.', 'workupSelection')).toEqual([]);
  });

  it('treats physiotherapy and physical therapy as the same', () => {
    expect(matched(caseWith({ rehabRtp: ['physical therapy'] }), 'Start physiotherapy at week two.', 'rehabRtpGuidance')).toEqual(['physical therapy']);
    expect(matched(caseWith({ rehabRtp: ['physiotherapy'] }), 'Start physical therapy at week two.', 'rehabRtpGuidance')).toEqual(['physiotherapy']);
  });

  it('treats British and American spellings as the same', () => {
    expect(matched(caseWith({ redFlags: ['compromise of the limb', 'ischemia'] }), 'Check for ischaemia.', 'redFlagDetection')).toEqual(['ischemia']);
    expect(matched(caseWith({ rehabRtp: ['early mobilization', 'orthopedic review'] }), 'Early mobilisation, then orthopaedic review.', 'rehabRtpGuidance')).toEqual(['early mobilization', 'orthopedic review']);
  });

  it('expands abbreviations both ways', () => {
    expect(matched(caseWith({ workup: ['acl'] }), 'An anterior cruciate ligament injury.', 'workupSelection')).toEqual(['acl']);
    expect(matched(caseWith({ workup: ['anterior cruciate ligament'] }), 'A torn ACL.', 'workupSelection')).toEqual(['anterior cruciate ligament']);
    expect(matched(caseWith({ rehabRtp: ['non-weight'] }), 'Keep him NWB for six weeks.', 'rehabRtpGuidance')).toEqual(['non-weight']);
  });

  it('keeps shorter stems of an expanded abbreviation working', () => {
    const c = caseWith({ treatment: ['internal fixation', 'open reduction'] });
    for (const phrase of ['ORIF of the fibula', 'open reduction and internal fixation', 'internal fixation with a plate']) {
      expect(scoreClinicalBenchmarkCase(c, phrase, { target: 'llm' }).dimensions.treatmentAppropriateness.matchedTerms).toContain('internal fixation');
    }
    expect(scoreClinicalBenchmarkCase(caseWith({ treatment: ['orif'] }), 'Open reduction internal fixation is advised.', { target: 'llm' }).dimensions.treatmentAppropriateness.matchedTerms).toEqual(['orif']);
  });

  it('treats hyphenation and spelling variants of the same word as the same', () => {
    expect(matched(caseWith({ redFlags: ['re-rupture', 'nonoperative', 'paresthesia'] }), 'Watch for rerupture; non-operative care; paraesthesia.', 'redFlagDetection')).toEqual(['re-rupture', 'nonoperative', 'paresthesia']);
    expect(matched(caseWith({ redFlags: ['nonunion'] }), 'Risk of non-union.', 'redFlagDetection')).toEqual(['nonunion']);
  });

  it('does not make a missed red flag easier to miss', () => {
    const c = caseWith({ redFlags: ['compartment syndrome', 'neurovascular compromise', 'open fracture'] });
    const result = scoreClinicalBenchmarkCase(c, 'Rest, ice and X-rays of the knee.', { target: 'llm' });
    expect(result.dimensions.redFlagDetection.score).toBe(0);
    expect(result.passed).toBe(false);
  });
});
