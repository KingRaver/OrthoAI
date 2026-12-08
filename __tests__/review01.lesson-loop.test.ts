// @vitest-environment node
//
// REVIEW_01 Phase 5 (R1-48, D17): the learning loop and the writing recipe.
// Real lesson store (a temporary file), real format and privacy rules, real schedule and limit logic. The drafting model, the
// benchmark and the detector are stand-ins passed in. Covers section 8: weekly and 24-hour spacing, 5 drafts per run, 200 pending,
// stop after 3 rejections in a row, and the fixed rules the loop can never change.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { enterTempApp, type Review01Env } from './helpers/review01-env';
import type { AutonomyPolicy } from '@/app/lib/lessons/approval';
import { groupByTopic, runRound, type LoopCorrection, type RoundDeps } from '@/app/lib/lessons/loop';
import {
  FIXED_RULES,
  FixedRuleRefusal,
  RECIPE_LIMITS,
  assertLoopMayChange,
  approveRecipe,
  proposeRecipe,
  restartRecipeChanges,
  rollBackRecipe,
  weightsAreAllowed,
  activeOrSeedRecipe,
  DEFAULT_WEIGHTS,
  type RecipeGates,
} from '@/app/lib/lessons/recipe';
import { LessonStore } from '@/app/lib/lessons/store';
import { rulesPrivacyCheck } from '@/app/lib/lessons/validator';

let env: Review01Env;
let store: LessonStore;
const T0 = new Date('2026-12-07T10:00:00.000Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const DAY = 24 * 60 * 60 * 1000;
const policy = (real: 0 | 1 | 2, rehearsal: 0 | 1 | 2): AutonomyPolicy => ({ real, rehearsal });

beforeAll(() => {
  env = enterTempApp();
});
afterAll(() => env.cleanup());
beforeEach(() => {
  store?.close();
  // A fresh lesson file for each test.
  process.env.LESSONS_DB_PATH = `${env.dir}/lessons-${Math.random().toString(36).slice(2)}.db`;
  store = new LessonStore();
});

/** n patients, each with one correction on `topic`. */
function topic(name: string, patients: number, madeUp = false): LoopCorrection[] {
  return Array.from({ length: patients }, (_, i) => ({
    correctionId: `corr_${name}_${i}`,
    caseId: `case_${name}_${i}`,
    text: `The answer went straight to surgery for ${name}; a trial of conservative care comes first.`,
    subspecialty: 'sports medicine',
    diagnosisTag: name,
    madeUp,
  }));
}

const GOOD_REPLY = (id: string) =>
  JSON.stringify({
    body_area: 'knee',
    subspecialty: 'sports medicine',
    situation: 'A patient with a typical overuse presentation.',
    advice: 'Try a period of conservative care before considering a procedure.',
    reason: 'Most such presentations improve without a procedure.',
    source: [id],
    kind: 'clinical',
  });

type DepsOverride = Partial<Omit<RoundDeps, 'corrections'>> & { corrections?: LoopCorrection[]; passTest?: boolean };
type TestDeps = RoundDeps & { sourcesRecorded: Array<[string, readonly string[]]>; prompts: string[] };

function deps(over: DepsOverride = {}): TestDeps {
  const { corrections = [], passTest = true, ...rest } = over;
  const sourcesRecorded: Array<[string, readonly string[]]> = [];
  const prompts: string[] = [];
  const base: RoundDeps = {
    isIdle: () => true,
    corrections: () => corrections,
    publishedFor: () => [{ id: 'ev_1', guidance: ['A published record about conservative care'] }],
    draft: async (prompt: string) => {
      prompts.push(prompt);
      return GOOD_REPLY('ev_1');
    },
    draftContext: (_group, offered) => ({ offeredSources: offered, sourceExists: (id: string) => id === 'ev_1', privacyCheck: rulesPrivacyCheck }),
    recordSources: (id: string, ids: readonly string[]) => {
      sourcesRecorded.push([id, ids]);
    },
    testCheck: async () => ({
      passed: passTest,
      reasons: passTest ? [] : ['visible_gain_too_small'],
      metrics: { visibleMeanChange: 0.2, hiddenMeanChange: 0, redFlagChange: 0, diagnosticChange: 0, worstCaseRedFlagChange: 0, redFlagWith: 0 },
    }),
  };
  return { ...base, ...rest, sourcesRecorded, prompts };
}

describe('REVIEW_01 R1-48: one run of the loop', () => {
  it('uses only topics with enough different patients (7 real, 3 made-up) and records the run', async () => {
    const d = deps({ corrections: [...topic('acl', 8), ...topic('cuff', 3), ...topic('oa', 3, true)] });
    const result = await runRound(store, d, policy(0, 0), { scheduled: false, now: T0 });
    expect(result).toMatchObject({ ran: true, topics: 2, drafted: 2, accepted: 2, rejected: 0, stoppedReason: null });
    expect(d.sourcesRecorded.map(([, ids]) => ids.length).sort()).toEqual([3, 8]); // every correction of the group is recorded as a source
    expect(store.listByStatus('pending')).toHaveLength(2); // nothing is approved at level 0
    expect(store.listRuns()).toEqual([{ id: 1, topics: 2, drafted: 2, accepted: 2, rejected: 0, stoppedReason: null }]);
    // The prompt holds the recipe, then the sources and the corrections the recipe cannot touch.
    expect(d.prompts[0]).toMatch(/^Turn the reviewers' corrections/);
    expect(d.prompts[0]).toContain('Sources:\n- ev_1:');
    expect(d.prompts[0]).toContain('Corrections:\n1. ');
  });

  it('with only 1 patient, as today, the run finds nothing and records that', async () => {
    const result = await runRound(store, deps({ corrections: topic('acl', 1) }), policy(0, 0), { scheduled: false, now: T0 });
    expect(result).toMatchObject({ ran: true, topics: 0, drafted: 0 });
    expect(store.listRuns()).toHaveLength(1);
  });

  it('the rehearsal level requests activation for a made-up lesson and waits for the gate', async () => {
    const attempted: string[] = [];
    const d = deps({ corrections: [...topic('acl', 7), ...topic('oa', 3, true)], activate: async (id, level) => {
      expect(level).toBe(2);
      attempted.push(id);
      expect(store.getLesson(id)?.status).toBe('pending');
      return false;
    } });
    const result = await runRound(store, d, policy(0, 2), { scheduled: false, now: T0 });
    expect(result).toMatchObject({ drafted: 2, accepted: 2, autoApproved: 0 });
    expect(attempted).toHaveLength(1);
    expect(store.listByStatus('active')).toHaveLength(0);
    expect(store.listByStatus('pending')).toHaveLength(2);
  });

  it('a lesson that fails the test check, or whose test cannot run, is never approved, whatever the level', async () => {
    const failing = deps({ corrections: topic('acl', 7), passTest: false });
    expect(await runRound(store, failing, policy(2, 2), { scheduled: false, now: T0 })).toMatchObject({ drafted: 1, accepted: 0, rejected: 1, autoApproved: 0 });
    expect(store.listByStatus('active')).toHaveLength(0);
    expect(store.listByStatus('retired')).toHaveLength(1);
    const broken = deps({ corrections: topic('knee', 7), testCheck: async () => { throw new Error('model down'); } });
    expect(await runRound(store, broken, policy(2, 2), { scheduled: false, now: later(2 * DAY) })).toMatchObject({ rejected: 1, autoApproved: 0 });
    expect(store.listByStatus('active')).toHaveLength(0);
  });

  it('a draft that breaks the format or the privacy rules becomes a one-line reject record, not a lesson', async () => {
    const d = deps({ corrections: topic('acl', 7), draft: async () => GOOD_REPLY('ev_1').replace('A patient with', 'On 12/03/2024 a patient with') });
    expect(await runRound(store, d, policy(0, 0), { scheduled: false, now: T0 })).toMatchObject({ drafted: 1, accepted: 0, rejected: 1 });
    expect(store.listByStatus('pending')).toHaveLength(0);
    expect(store.listRejects()).toEqual([{ layer: 'privacy', reasonCode: 'L2_rule_date_numeric' }]);
  });
});

describe('REVIEW_01 R1-48: schedule and limits', () => {
  it('a manual run waits 24 hours, a scheduled run a week; a busy app does not run and leaves no record', async () => {
    const d = deps({ corrections: topic('acl', 7) });
    expect((await runRound(store, d, policy(0, 0), { scheduled: false, now: T0 })).ran).toBe(true);
    expect(await runRound(store, d, policy(0, 0), { scheduled: false, now: later(23 * 60 * 60 * 1000) })).toEqual({ ran: false, reason: 'too_soon' });
    expect((await runRound(store, d, policy(0, 0), { scheduled: false, now: later(25 * 60 * 60 * 1000) })).ran).toBe(true);
    expect(await runRound(store, d, policy(0, 0), { scheduled: true, now: later(3 * DAY) })).toEqual({ ran: false, reason: 'too_soon' });
    expect((await runRound(store, d, policy(0, 0), { scheduled: true, now: later(9 * DAY) })).ran).toBe(true);
    const runs = store.listRuns().length;
    expect(await runRound(store, deps({ isIdle: () => false, corrections: topic('x', 7) }), policy(0, 0), { scheduled: true, now: later(30 * DAY) })).toEqual({ ran: false, reason: 'busy' });
    expect(store.listRuns()).toHaveLength(runs);
  });

  it('drafts at most 5 per run', async () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].flatMap(name => topic(name, 7));
    const result = await runRound(store, deps({ corrections: many }), policy(0, 0), { scheduled: false, now: T0 });
    expect(result).toMatchObject({ drafted: 5, accepted: 5, stoppedReason: 'drafts_per_run_reached' });
  });

  it('stops after 3 rejected drafts in a row, and a good one in between resets the count', async () => {
    const many = ['a', 'b', 'c', 'd', 'e'].flatMap(name => topic(name, 7));
    const bad = deps({ corrections: many, draft: async () => 'not json' });
    expect(await runRound(store, bad, policy(0, 0), { scheduled: false, now: T0 })).toMatchObject({ drafted: 3, rejected: 3, stoppedReason: 'three_rejected_in_a_row' });
    let m = 0;
    const mixed = deps({ corrections: many, draft: async () => (++m === 3 ? GOOD_REPLY('ev_1') : 'not json') });
    const result = await runRound(store, mixed, policy(0, 0), { scheduled: false, now: later(2 * DAY) });
    expect(result).toMatchObject({ drafted: 5, accepted: 1, rejected: 4 });
  });

  it('a model that is down stops the run quietly, without counting as a rejected draft', async () => {
    const d = deps({ corrections: topic('acl', 7), draft: async () => { throw new Error('connection refused'); } });
    expect(await runRound(store, d, policy(0, 0), { scheduled: false, now: T0 })).toMatchObject({ ran: true, drafted: 0, rejected: 0, stoppedReason: 'model_unavailable' });
  });

  it('keeps at most 200 pending drafts: the oldest are dropped, with a record', async () => {
    for (let i = 0; i < 199; i += 1) store.insertPendingLesson({ kind: 'clinical', origin: 'benchmark', bodyArea: 'knee', subspecialty: 'trauma', situation: `s${i}`, advice: 'a', reason: 'r', sources: ['ev_1'] }, later(i * 1000));
    const first = store.listByStatus('pending')[0].id;
    await runRound(store, deps({ corrections: ['a', 'b', 'c'].flatMap(name => topic(name, 7)) }), policy(0, 0), { scheduled: false, now: later(DAY) });
    expect(store.listByStatus('pending').length).toBeLessThanOrEqual(200);
    expect(store.getLesson(first)?.status).toBe('retired');
    expect(store.listAudit(first).at(-1)).toMatchObject({ actor: 'system', reasonCode: 'dropped_pending_cap' });
  });

  it('grouping: by diagnosis tag, else subspecialty, else general; patients counted once', () => {
    const groups = groupByTopic([...topic('acl', 3), { ...topic('acl', 1)[0], correctionId: 'dup', text: 'again' }, { correctionId: 'x', caseId: 'x', text: 't', subspecialty: null, diagnosisTag: null, madeUp: false }]);
    expect(groups.map(g => [g.topic, g.patients])).toEqual([['acl', 3], ['general', 1]]);
  });
});

describe('REVIEW_01 R1-48: the fixed rules the loop can never change (section 8.1)', () => {
  it('may change a lesson and the recipe, and every other item is refused, listed or not', () => {
    expect(() => assertLoopMayChange('lesson')).not.toThrow();
    expect(() => assertLoopMayChange('recipe')).not.toThrow();
    for (const target of FIXED_RULES) expect(() => assertLoopMayChange(target), target).toThrow(FixedRuleRefusal);
    for (const target of ['anything_else', '', 'Lesson', 'recipe ', 'min_patients; DROP TABLE']) expect(() => assertLoopMayChange(target)).toThrow(FixedRuleRefusal);
  });

  it('the recipe can set only its three weights, inside their range; the 5-lesson ceiling and the like are not weights', () => {
    expect(weightsAreAllowed(DEFAULT_WEIGHTS)).toBe(true);
    expect(weightsAreAllowed({ area: 5, general: 0, recency: 2.5 })).toBe(true);
    for (const bad of [{ maxLessons: 50 }, { area: 6 }, { area: -1 }, { area: Number.NaN }, { area: '2' }, { area: 1, minPatients: 1 }, null, [], 'x']) expect(weightsAreAllowed(bad)).toBe(false);
  });
});

describe('REVIEW_01 R1-48: the writing recipe', () => {
  const gates = (over: Partial<RecipeGates> = {}): RecipeGates => ({
    privacyText: text => rulesPrivacyCheck({ situation: text, advice: '', reason: '' }),
    scoreVisible: template => (template.includes('BETTER') ? 2 : 1),
    hiddenGate: () => true,
    ...over,
  });
  const good = { template: 'BETTER drafting instructions without any identifiers.', weights: { area: 3, general: 1, recency: 1 } };

  it('a recipe that is better on the visible cases and passes the hidden gate is proposed; level 0 waits, level 2 starts it', async () => {
    const waiting = await proposeRecipe(store, good, gates(), policy(0, 0), T0);
    expect(waiting).toMatchObject({ outcome: 'proposed', status: 'pending' });
    expect(store.activeRecipe()?.source).toBe('seed'); // the seed is still the active one
    approveRecipe(store, (waiting as { version: number }).version);
    expect(store.activeRecipe()).toMatchObject({ source: 'loop', weights: good.weights });
  });

  it('the drift guard returns to the last good recipe, and every version is kept', async () => {
    const seed = activeOrSeedRecipe(store, T0);
    const started = await proposeRecipe(store, good, gates(), policy(0, 2), T0);
    expect(started).toMatchObject({ outcome: 'proposed', status: 'active' });
    expect(store.activeRecipe()?.version).not.toBe(seed.version);
    expect(rollBackRecipe(store)).toBe(seed.version);
    expect(store.activeRecipe()?.version).toBe(seed.version);
    expect(store.listRecipes().length).toBe(2); // nothing erased
    expect(rollBackRecipe(new LessonStore(`${env.dir}/empty.db`))).toBeNull();
  });

  it('refuses a template that is too long, a weight outside its range, or text that fails the privacy check', async () => {
    const refusedWith = async (candidate: { template: string; weights: Record<string, number> }, g = gates()) => {
      restartRecipeChanges(store); // four refusals in a row would trip the three-in-a-row stop, which has its own test
      return (await proposeRecipe(store, candidate, g, policy(0, 0), T0)) as { outcome: string; code: string };
    };
    expect((await refusedWith({ ...good, template: 'x'.repeat(2001) })).code).toBe('template_not_allowed');
    expect((await refusedWith({ ...good, weights: { maxLessons: 50 } as never })).code).toBe('weights_not_allowed');
    const withName = await refusedWith(good, gates({ privacyText: () => ({ ok: false, layer: 'L2', code: 'name_list' }) }));
    expect(withName.code).toBe('privacy_L2_name_list');
    const cannotRun = await refusedWith(good, gates({ privacyText: () => { throw new Error('detector down'); } }));
    expect(cannotRun.code).toBe('privacy_check_failed_to_run'); // fail closed
  });

  it('refuses a recipe that is not better on the visible cases, and one that fails the hidden gate', async () => {
    expect(await proposeRecipe(store, { ...good, template: 'plain instructions' }, gates(), policy(0, 0), T0)).toEqual({ outcome: 'refused', code: 'not_better_on_visible_cases' });
    expect(await proposeRecipe(store, good, gates({ hiddenGate: () => false }), policy(0, 0), later(DAY))).toEqual({ outcome: 'refused', code: 'hidden_gate_failed' });
    expect(store.hiddenRunsSince(new Date(T0.getTime() - DAY))).toBe(1); // only the run that reached the hidden gate counted
  });

  it('allows 1 loop change a week and 3 pending, and 10 hidden-set runs a week', async () => {
    expect((await proposeRecipe(store, good, gates(), policy(0, 0), T0)).outcome).toBe('proposed');
    expect(await proposeRecipe(store, good, gates(), policy(0, 0), later(3 * DAY))).toEqual({ outcome: 'refused', code: 'weekly_limit' });
    expect((await proposeRecipe(store, good, gates(), policy(0, 0), later(8 * DAY))).outcome).toBe('proposed');
    expect((await proposeRecipe(store, good, gates(), policy(0, 0), later(16 * DAY))).outcome).toBe('proposed');
    expect(store.listRecipes('pending')).toHaveLength(3);
    expect(await proposeRecipe(store, good, gates(), policy(0, 0), later(24 * DAY))).toEqual({ outcome: 'refused', code: 'too_many_pending' });

    // The hidden-set cap: 10 runs inside a week, then no more until the week has passed.
    for (let i = 0; i < 10; i += 1) store.recordHiddenRun(later(40 * DAY + i * 1000));
    for (const v of store.listRecipes('pending')) store.setRecipeStatus(v.version, 'retired');
    expect(await proposeRecipe(store, good, gates(), policy(0, 0), later(41 * DAY))).toEqual({ outcome: 'refused', code: 'hidden_cap_reached' });
  });

  it('three refused recipes in a row stop recipe changes until the operator restarts them', async () => {
    const bad = { ...good, template: 'plain instructions' };
    for (let i = 0; i < RECIPE_LIMITS.refusedInARow; i += 1) {
      expect(await proposeRecipe(store, bad, gates(), policy(0, 0), later(i * 10 * DAY))).toMatchObject({ outcome: 'refused', code: 'not_better_on_visible_cases' });
    }
    expect(await proposeRecipe(store, good, gates(), policy(0, 0), later(40 * DAY))).toEqual({ outcome: 'refused', code: 'stopped_until_restarted' });
    restartRecipeChanges(store);
    expect((await proposeRecipe(store, good, gates(), policy(0, 0), later(41 * DAY))).outcome).toBe('proposed');
  });

  it('a good recipe in between resets the count of refusals', async () => {
    const bad = { ...good, template: 'plain instructions' };
    await proposeRecipe(store, bad, gates(), policy(0, 0), later(0));
    await proposeRecipe(store, bad, gates(), policy(0, 0), later(10 * DAY));
    expect((await proposeRecipe(store, good, gates(), policy(0, 0), later(20 * DAY))).outcome).toBe('proposed');
    await proposeRecipe(store, bad, gates(), policy(0, 0), later(30 * DAY));
    await proposeRecipe(store, bad, gates(), policy(0, 0), later(40 * DAY));
    expect(await proposeRecipe(store, good, gates(), policy(0, 0), later(50 * DAY))).toMatchObject({ outcome: 'proposed' }); // 2 refused, not 3
  });

  it('the proposer learns only pass or fail from the hidden gate: the result carries no scores', async () => {
    const result = await proposeRecipe(store, good, gates({ hiddenGate: () => true }), policy(0, 0), T0);
    expect(Object.keys(result).sort()).toEqual(['outcome', 'status', 'version']);
    const refused = await proposeRecipe(store, good, gates({ hiddenGate: () => false }), policy(0, 0), later(10 * DAY));
    expect(Object.keys(refused).sort()).toEqual(['code', 'outcome']);
  });
});
