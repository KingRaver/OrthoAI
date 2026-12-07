/**
 * The writing recipe and the limits on what the loop may change (R1-48, D17; specs/PRIVATE_LEARNING.md sections 8.1 and 8.2).
 *
 * The loop may change two things: lessons, and the recipe (the drafting instructions and the weights that choose which lessons go
 * into an answer). Everything else is a fixed rule outside its reach, and the one place the loop writes through,
 * `assertLoopMayChange`, refuses anything not on the short allow-list. A recipe change needs: the stop flag clear, at most 1 loop
 * change a week and 3 pending, a template of at most 2,000 characters whose text passes the privacy check, weights inside their
 * range, a better score than the active recipe on the visible cases, one run of the hidden-case gate (at most 10 a week; the
 * hidden scores are never shown to whoever proposes), and approval. Three refused recipes in a row stop recipe changes until the
 * operator restarts them. Every version is kept; the drift guard returns to the last good one.
 */

import { LESSON_BODY_AREAS, LESSON_SUBSPECIALTIES } from './format';
import type { AutonomyPolicy } from './approval';
import type { LessonStore, StoredRecipe } from './store';
import type { PrivacyVerdict } from './validator';

const DAY = 24 * 60 * 60 * 1000;
export const RECIPE_LIMITS = { templateMax: 2000, changesPerWeek: 1, pendingMax: 3, hiddenRunsPerWeek: 10, refusedInARow: 3 } as const;

/** What the loop may change. */
const LOOP_MAY_CHANGE: ReadonlySet<string> = new Set(['lesson', 'recipe']);

/** What it may not (section 8.1). Listed so a test can try every one; the allow-list above is what actually decides. */
export const FIXED_RULES = [
  'privacy_check',
  'privacy_thresholds',
  'test_check',
  'benchmark_cases',
  'hidden_cases',
  'lesson_fields',
  'lesson_vocabularies',
  'size_limits',
  'ceilings',
  'min_patients',
  'exclude_switch',
  'approval',
  'autonomy',
  'schedule',
  'drift_guard',
  'fixed_rules',
  'models',
  'settings',
  'temperature',
  'tools',
  'code',
] as const;

export class FixedRuleRefusal extends Error {
  constructor(target: string) {
    super(`The learning loop may not change "${target}".`);
    this.name = 'FixedRuleRefusal';
  }
}

/** The only gate for a change the loop makes. Anything not on the allow-list is refused, listed or not. */
export function assertLoopMayChange(target: string): void {
  if (!LOOP_MAY_CHANGE.has(target)) throw new FixedRuleRefusal(target);
}

/** The weights the recipe may set, with their allowed range. A weight that is not here cannot be set (no `maxLessons`, for one). */
export const WEIGHT_RANGES: Readonly<Record<string, readonly [number, number]>> = { area: [0, 5], general: [0, 5], recency: [0, 5] };
export const DEFAULT_WEIGHTS: Record<string, number> = { area: 2, general: 1, recency: 0.5 };

export function weightsAreAllowed(weights: unknown): weights is Record<string, number> {
  if (weights === null || typeof weights !== 'object' || Array.isArray(weights)) return false;
  return Object.entries(weights).every(([key, value]) => {
    const range = WEIGHT_RANGES[key];
    return range !== undefined && typeof value === 'number' && Number.isFinite(value) && value >= range[0] && value <= range[1];
  });
}

/** The first recipe, from the instructions tested in M22. The corrections and the sources are added after it, outside the recipe's reach. */
export const SEED_TEMPLATE = [
  "Turn the reviewers' corrections below into ONE general lesson for an orthopedic assistant.",
  'Reply with only a JSON object with exactly these fields:',
  `- body_area: one of ${LESSON_BODY_AREAS.join(', ')}`,
  `- subspecialty: one of ${LESSON_SUBSPECIALTIES.join(', ')}`,
  '- situation: when the lesson applies, in general terms (at most 200 characters)',
  '- advice: what to do or check (at most 400 characters)',
  '- reason: why, in general terms (at most 300 characters)',
  '- source: a list of 1 to 3 ids, chosen only from the sources given below',
  '- kind: "clinical"',
  'The lesson must not contain names, dates, places, exact ages, ID numbers, contact details or any rare combination of facts.',
  'Use only what several of the corrections agree on.',
].join('\n');

/** The active recipe, creating the seed recipe the first time. */
export function activeOrSeedRecipe(store: LessonStore, now: Date = new Date()): StoredRecipe {
  const active = store.activeRecipe();
  if (active) return active;
  store.insertRecipe(SEED_TEMPLATE, DEFAULT_WEIGHTS, 'seed', 'active', now);
  return store.activeRecipe() as StoredRecipe;
}

export interface RecipeGates {
  /** The privacy check on text (layers L1 to L3: rules, names, detector). It must refuse when it cannot run. */
  privacyText: (text: string) => PrivacyVerdict | Promise<PrivacyVerdict>;
  /** Score a template on the visible cases: how many drafts pass every check and the benchmark change they produce, as one number. */
  scoreVisible: (template: string) => number | Promise<number>;
  /** One run on the hidden cases. Returns pass or fail only: the hidden scores never leave this call. */
  hiddenGate: (template: string) => boolean | Promise<boolean>;
}

export type RecipeOutcome =
  | { outcome: 'proposed'; version: number; status: 'pending' | 'active' }
  | { outcome: 'refused'; code: string };

const REFUSED_COUNT = 'recipe_refused_in_a_row';
const STOPPED = 'recipe_stopped';
const LAST_GOOD = 'last_good_recipe';

/** Propose a recipe. Every refusal after the cheap checks counts toward the three-in-a-row stop. */
export async function proposeRecipe(
  store: LessonStore,
  candidate: { template: string; weights: Record<string, number> },
  gates: RecipeGates,
  policy: AutonomyPolicy,
  now: Date = new Date()
): Promise<RecipeOutcome> {
  assertLoopMayChange('recipe');
  if (store.getState(STOPPED) === '1') return { outcome: 'refused', code: 'stopped_until_restarted' };
  const week = new Date(now.getTime() - 7 * DAY);
  if (store.countRecipesSince('loop', week) >= RECIPE_LIMITS.changesPerWeek) return { outcome: 'refused', code: 'weekly_limit' };
  if (store.listRecipes('pending').length >= RECIPE_LIMITS.pendingMax) return { outcome: 'refused', code: 'too_many_pending' };

  const refuse = (code: string): RecipeOutcome => {
    const inARow = Number(store.getState(REFUSED_COUNT) ?? '0') + 1;
    store.setState(REFUSED_COUNT, String(inARow));
    if (inARow >= RECIPE_LIMITS.refusedInARow) store.setState(STOPPED, '1');
    return { outcome: 'refused', code };
  };

  if (typeof candidate.template !== 'string' || candidate.template.trim() === '' || candidate.template.length > RECIPE_LIMITS.templateMax) return refuse('template_not_allowed');
  if (!weightsAreAllowed(candidate.weights)) return refuse('weights_not_allowed');

  let verdict: PrivacyVerdict;
  try {
    verdict = await gates.privacyText(candidate.template);
  } catch {
    return refuse('privacy_check_failed_to_run');
  }
  if (!verdict.ok) return refuse(`privacy_${verdict.layer}_${verdict.code}`);

  const active = activeOrSeedRecipe(store, now);
  let better = false;
  try {
    better = (await gates.scoreVisible(candidate.template)) > (await gates.scoreVisible(active.template));
  } catch {
    return refuse('scoring_failed_to_run');
  }
  if (!better) return refuse('not_better_on_visible_cases');

  if (store.hiddenRunsSince(week) >= RECIPE_LIMITS.hiddenRunsPerWeek) return { outcome: 'refused', code: 'hidden_cap_reached' }; // not the candidate's fault
  store.recordHiddenRun(now);
  let passed = false;
  try {
    passed = await gates.hiddenGate(candidate.template);
  } catch {
    return refuse('hidden_gate_failed_to_run');
  }
  if (!passed) return refuse('hidden_gate_failed');

  store.setState(REFUSED_COUNT, '0');
  // It needs approval like a lesson. Recipes learn only from made-up cases, so the rehearsal level applies.
  const status = policy.rehearsal === 2 ? 'active' : 'pending';
  const version = store.insertRecipe(candidate.template, candidate.weights, 'loop', 'pending', now);
  if (status === 'active') activateRecipe(store, version);
  return { outcome: 'proposed', version, status };
}

/** Make a recipe the active one, remembering the one it replaces as the last good version. */
export function activateRecipe(store: LessonStore, version: number): void {
  const previous = store.activeRecipe();
  if (previous && previous.version !== version) store.setState(LAST_GOOD, String(previous.version));
  store.setRecipeStatus(version, 'active');
}

/** The operator approves a pending recipe. */
export function approveRecipe(store: LessonStore, version: number): void {
  if (!store.listRecipes('pending').some(recipe => recipe.version === version)) throw new Error('There is no such pending recipe.');
  activateRecipe(store, version);
}

/** The drift guard: return to the last good recipe. Returns its version, or null if there is none to return to. */
export function rollBackRecipe(store: LessonStore): number | null {
  const last = Number(store.getState(LAST_GOOD) ?? '');
  if (!Number.isInteger(last) || !store.listRecipes().some(recipe => recipe.version === last)) return null;
  store.setRecipeStatus(last, 'active');
  return last;
}

/** Only the operator restarts recipe changes after three refusals in a row. */
export function restartRecipeChanges(store: LessonStore): void {
  store.setState(STOPPED, '0');
  store.setState(REFUSED_COUNT, '0');
}
