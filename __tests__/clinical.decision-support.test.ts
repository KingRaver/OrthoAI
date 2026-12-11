// @vitest-environment node
//
// REVIEW_02 R02-M10: unit tests for the rule-based decision support. They record what the rules do;
// they are not a statement that the rules are clinically right.

import { describe, expect, it } from 'vitest';
import {
  buildCaseDashboard,
  buildClinicalDecisionBundle,
  calculateKoos,
  calculateOdi,
  calculateWomac,
  detectRedFlags,
  estimateReturnTimeline,
  predictSurgicalOutcome,
  rankDifferentialDiagnoses,
  stratifyComplicationRisk,
} from '@/app/lib/clinical/decisionSupport';
import type { CaseEvent, PatientCase } from '@/app/lib/cases/types';

const flags = (complaint: string, history?: string) => detectRedFlags({ complaint, history }).map(flag => flag.id);

describe('detectRedFlags', () => {
  it.each([
    ['saddle anaesthesia after lifting', 'rf-cauda-equina'],
    ['back pain with urinary retention', 'rf-cauda-equina'],
    ['hot swollen knee since yesterday', 'rf-septic-joint'],
    ['fever and a painful hip', 'rf-septic-joint'],
    ['pain out of proportion after a tibial fracture', 'rf-compartment'],
    ['new foot drop', 'rf-neurovascular'],
  ])('flags "%s"', (complaint, id) => {
    expect(flags(complaint)).toContain(id);
  });

  it.each([
    'denies saddle anesthesia',
    'no urinary retention, back pain for a week',
    'knee pain without fever',
    'family history of cauda equina syndrome',
    'what is compartment syndrome?',
    'mechanical knee pain on stairs',
  ])('does not flag "%s"', complaint => {
    expect(flags(complaint)).toEqual([]);
  });

  it('reads the history as well as the complaint', () => {
    expect(flags('back pain', 'now with urinary retention')).toContain('rf-cauda-equina');
  });
});

describe('rankDifferentialDiagnoses', () => {
  it('puts the likelier diagnosis first and keeps likelihoods in range', () => {
    const ranked = rankDifferentialDiagnoses({ complaint: 'knee instability after a pivot' });
    expect(ranked.map(item => item.diagnosis)).toEqual(['ACL rupture', 'Meniscal tear']);
    expect(ranked[0].likelihood).toBeGreaterThan(ranked[1].likelihood);
    for (const item of ranked) {
      expect(item.likelihood).toBeGreaterThanOrEqual(0.1);
      expect(item.likelihood).toBeLessThanOrEqual(0.95);
    }
  });

  it('always offers something', () => {
    expect(rankDifferentialDiagnoses({ complaint: 'sore thumb' })).toHaveLength(1);
  });
});

describe('risk, outcome and return timeline', () => {
  const input = { complaint: 'knee', age: 70, comorbidities: ['diabetes', 'smoker'], daysSinceInjury: 60 };

  it('adds up the contributors', () => {
    const risk = stratifyComplicationRisk(input);
    expect(risk.score).toBe(6);
    expect(risk.level).toBe('moderate');
    expect(risk.contributors.reduce((sum, item) => sum + item.points, 0)).toBe(6);
  });

  it('moves the outcome and timeline with the risk', () => {
    expect(predictSurgicalOutcome(input).probabilityGoodOutcome).toBe(0.52);
    expect(estimateReturnTimeline(input)).toEqual({ returnToWorkWeeks: 8, returnToSportWeeks: 21 });
    expect(estimateReturnTimeline({ complaint: 'knee' })).toEqual({ returnToWorkWeeks: 6, returnToSportWeeks: 16 });
  });
});

describe('outcome scores clamp each answer to its range', () => {
  it('WOMAC', () => expect(calculateWomac([4, 4, 10, -1])).toEqual({ total: 12, normalized: 87.5 }));
  it('KOOS', () => expect(calculateKoos({ pain: 50, symptoms: 60, adl: 70, sport: 80, qol: 200 })).toEqual({ average: 72 }));
  it('ODI', () => expect(calculateOdi([5, 5, 9, 0, 1])).toEqual({ total: 16, percentDisability: 32 }));
});

describe('buildCaseDashboard', () => {
  const patient = {
    id: 'case_1',
    title: 'Knee',
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-11T00:00:00Z',
  } as PatientCase;
  const event = (event_type: string, day: number, value?: number) =>
    ({
      id: `e${day}`,
      case_id: 'case_1',
      event_type,
      summary: null,
      details: value === undefined ? null : { measure: 'KOOS', value },
      occurred_at: `2026-01-0${day}T00:00:00Z`,
      created_at: `2026-01-0${day}T00:00:00Z`,
    }) as CaseEvent;

  it('says when nothing is documented', () => {
    expect(buildCaseDashboard(patient, []).alerts.map(alert => alert.message)).toEqual(['No timeline events documented yet.']);
  });

  it('marks the phases reached and warns about a falling score', () => {
    const dashboard = buildCaseDashboard(patient, [event('consultation', 2, 70), event('outcome', 5, 55)]);
    expect(dashboard.overview).toMatchObject({ timelineDays: 10, totalEvents: 2 });
    expect(dashboard.treatmentProgress.filter(item => item.completed).map(item => item.phase)).toEqual([
      'Initial Assessment',
      'Outcome Review',
    ]);
    expect(dashboard.alerts).toEqual([{ level: 'high', message: 'Latest KOOS trend declined (70 -> 55).' }]);
  });
});

describe('buildClinicalDecisionBundle', () => {
  it('carries the red flags into the workup', () => {
    const bundle = buildClinicalDecisionBundle({ complaint: 'back pain with saddle anesthesia' });
    expect(bundle.redFlags.map(flag => flag.id)).toEqual(['rf-cauda-equina']);
    expect(bundle.workup.immediateActions).toHaveLength(1);
    expect(bundle.workup.consults).toContain('Urgent emergency/surgical consultation');
  });
});
