/**
 * The learning loop (R1-48, D17, D20; specs/PRIVATE_LEARNING.md sections 3 and 8): one run turns groups of corrections into lesson
 * drafts, checks them, and hands what passes to the approval policy. It runs weekly while the app is idle, at most once in 24 hours.
 * It changes lessons and the recipe, and nothing else (`recipe.ts`). Everything it touches is passed in, so this folder still imports
 * nothing from the patient store; `app/lib/learning/rounds.ts` supplies the real parts.
 *
 * Limits (section 6): at most 5 new drafts per run, at most 200 pending drafts (the oldest dropped with a record), and a run stops
 * after 3 rejected drafts in a row. A group is used only if it has enough different patients (7, or the rehearsal size when every
 * source is made-up, D27). Nothing here approves a lesson by itself: `submitForReview` applies the policy.
 */

import { LESSON_LIMITS, minPatientsFor } from '@/app/lib/learning/limits';
import { submitForReview, type AutonomyLevel, type AutonomyPolicy } from './approval';
import { lessonJsonSchema } from './format';
import { activeOrSeedRecipe, assertLoopMayChange } from './recipe';
import type { LessonStore, StoredLesson, StoredRecipe } from './store';
import type { TestCheckVerdict } from './testCheck';
import { processDraft, type DraftContext } from './validator';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export interface LoopCorrection {
  correctionId: string;
  caseId: string;
  /** The user who owns the patient. A topic group never mixes users (D19). */
  ownerUserId?: string | null;
  text: string;
  subspecialty: string | null;
  diagnosisTag: string | null;
  madeUp: boolean;
}

export interface PublishedRecord {
  id: string;
  guidance: readonly string[];
}

export interface TopicGroup {
  topic: string;
  ownerUserId: string | null;
  corrections: LoopCorrection[];
  patients: number;
  allMadeUp: boolean;
}

export interface RoundDeps {
  isIdle: () => boolean;
  corrections: () => LoopCorrection[];
  /** Published records to offer for a topic (the model may cite only these). At most 3 are used. */
  publishedFor: (group: TopicGroup) => PublishedRecord[];
  /** Ask the local drafting model. `schema` is the JSON schema for the server to hold it to (layer 1). */
  draft: (prompt: string, schema: Record<string, unknown>) => Promise<string>;
  /** The checks for one draft: format sources, privacy stack. Built by the caller from the group. */
  draftContext: (group: TopicGroup, offered: readonly string[]) => DraftContext | Promise<DraftContext>;
  /** Record which corrections a lesson was drawn from (the patient store keeps this). */
  recordSources: (lessonId: string, correctionIds: readonly string[]) => void;
  testCheck: (lesson: StoredLesson) => Promise<TestCheckVerdict>;
  activate?: (lessonId: string, level: AutonomyLevel) => Promise<boolean>;
  rehearsalMinPatients?: number;
}

export interface RoundOptions {
  /** A scheduled run waits a week since the last; a manual run waits 24 hours. */
  scheduled: boolean;
  now?: Date;
}

export type RoundResult =
  | { ran: false; reason: 'too_soon' | 'busy' }
  | { ran: true; topics: number; drafted: number; accepted: number; rejected: number; autoApproved: number; autoApprovedIds: string[]; stoppedReason: string | null };

/** Group corrections by topic: the diagnosis tag, else the subspecialty, else general. */
export function groupByTopic(corrections: readonly LoopCorrection[]): TopicGroup[] {
  // R1-53, D19: the 7-patient count is within one user's patients, so each user's corrections form their own groups.
  const byTopic = new Map<string, { owner: string | null; topic: string; list: LoopCorrection[] }>();
  for (const correction of corrections) {
    const topic = (correction.diagnosisTag || correction.subspecialty || 'general').trim().toLowerCase();
    const owner = correction.ownerUserId ?? null;
    const key = `${owner ?? ''}\u0000${topic}`;
    const entry = byTopic.get(key) ?? { owner, topic, list: [] };
    entry.list.push(correction);
    byTopic.set(key, entry);
  }
  return [...byTopic.values()]
    .map(({ owner, topic, list }) => ({
      topic,
      ownerUserId: owner,
      corrections: list,
      patients: new Set(list.map(c => c.caseId)).size,
      allMadeUp: list.every(c => c.madeUp === true),
    }))
    .sort((a, b) => b.patients - a.patients || a.topic.localeCompare(b.topic));
}

/** The request for the drafting model: the recipe's instructions, then the sources and the corrections, which the recipe cannot touch. */
export function composeDraftPrompt(recipe: StoredRecipe, group: TopicGroup, offered: readonly PublishedRecord[]): string {
  const sources = offered.map(record => `- ${record.id}: ${record.guidance.join(' ')}`).join('\n');
  const corrections = group.corrections.map((c, i) => `${i + 1}. ${c.text.replace(/\s+/g, ' ').trim().slice(0, 600)}`).join('\n');
  const guidance = 'Use the approved guidance under Sources for every sentence in situation, advice and reason. Preserve conditions and limits. Use corrections only to choose the topic.';
  return `${recipe.template}\n\n${guidance}\n\nSources:\n${sources}\n\nCorrections:\n${corrections}`;
}

export async function runRound(store: LessonStore, deps: RoundDeps, policy: AutonomyPolicy, options: RoundOptions): Promise<RoundResult> {
  assertLoopMayChange('lesson');
  const now = options.now ?? new Date();
  const last = store.lastRunStart();
  if (last && now.getTime() - last.getTime() < (options.scheduled ? 7 * DAY : DAY)) return { ran: false, reason: 'too_soon' };
  if (!deps.isIdle()) return { ran: false, reason: 'busy' };

  const runId = store.startRun(now);
  const recipe = activeOrSeedRecipe(store, now);
  // Room for the new drafts: the oldest pending drafts beyond the cap are dropped, with a record.
  store.dropOldestPending(LESSON_LIMITS.pendingMax - LESSON_LIMITS.newDraftsPerRun, now);

  const groups = groupByTopic(deps.corrections()).filter(group => group.patients >= minPatientsFor(group.allMadeUp, deps.rehearsalMinPatients));
  let drafted = 0;
  let accepted = 0;
  let rejected = 0;
  let autoApproved = 0;
  const autoApprovedIds: string[] = [];
  let inARow = 0;
  let stoppedReason: string | null = null;

  for (const group of groups) {
    if (drafted >= LESSON_LIMITS.newDraftsPerRun) {
      stoppedReason = 'drafts_per_run_reached';
      break;
    }
    if (inARow >= 3) {
      stoppedReason = 'three_rejected_in_a_row';
      break;
    }
    const offered = deps.publishedFor(group).slice(0, LESSON_LIMITS.sourcesMax);
    if (offered.length === 0) continue; // nothing published to cite: no lesson is drafted for this topic
    let reply: string;
    try {
      reply = await deps.draft(composeDraftPrompt(recipe, group, offered), lessonJsonSchema(offered.map(r => r.id)));
    } catch {
      stoppedReason = 'model_unavailable';
      break;
    }
    drafted += 1;
    const context = await deps.draftContext(group, offered.map(r => r.id));
    const result = await processDraft(store, reply, context, now);
    if (!result.ok) {
      rejected += 1;
      inARow += 1;
      continue;
    }
    deps.recordSources(result.id, group.corrections.map(c => c.correctionId));
    store.setOwner(result.id, group.ownerUserId); // R1-53: the lesson belongs to the user whose patients support it
    const lesson = store.getLesson(result.id) as StoredLesson;
    const version = store.lessonVersion(result.id);
    store.recordCheck(result.id, 'test_check', false, 'running', now, version);
    let verdict: TestCheckVerdict | null = null;
    try {
      verdict = await deps.testCheck(lesson);
    } catch {
      verdict = null; // the test could not run: the lesson is not approved
    }
    const checks = [
      { name: 'test_check', version, passed: verdict?.passed === true, code: verdict ? (verdict.reasons[0] ?? 'ok') : 'failed_to_run' },
    ];
    const outcome = submitForReview(store, result.id, checks, group.allMadeUp, policy, now);
    if (outcome.outcome === 'rejected') {
      rejected += 1;
      inARow += 1;
    } else {
      accepted += 1;
      inARow = 0;
      if (outcome.outcome === 'auto_requested' && await deps.activate?.(result.id, outcome.level)) {
        autoApproved += 1;
        autoApprovedIds.push(result.id);
      }
    }
  }
  if (inARow >= 3 && stoppedReason === null) stoppedReason = 'three_rejected_in_a_row';

  store.finishRun(runId, { topics: groups.length, drafted, accepted, rejected, stoppedReason }, now);
  return { ran: true, topics: groups.length, drafted, accepted, rejected, autoApproved, autoApprovedIds, stoppedReason };
}
