/**
 * Calibration: plant known errors into copies, mix them with clean copies under neutral ids, and measure what the
 * reviewers catch, type by type. The result is compared with the pass marks written down before the run.
 */
import { normalizeForKey, seededRandom, shuffle, type Change } from './core';
import { PatchError, applyChange, newErrors } from './patch';
import type { ErrorType, Finding, Job } from './job';

export interface PlantRecord {
  plantId: string;
  itemId: string;
  typeId: string;
  path: string;
  text: string;
  /** The text was taken out of the item, so a correcting change must put it back. */
  removed?: boolean;
}

export interface CalibrationSet<Doc> {
  doc: Doc;
  /** The same items without any planted error, so a fixed check that already fires on the original is not counted as a catch. */
  originalDoc: Doc;
  plants: PlantRecord[];
  cleanIds: string[];
}

export interface CalibrationOptions {
  seed: number;
  plantsPerType: number;
  cleanCount: number;
  /** Prefix for the neutral ids, for example "cal". */
  idPrefix: string;
  /** Sets the neutral id on a copy. Jobs know where their ids live. */
  setId(item: Record<string, unknown>, id: string): void;
}

export function buildCalibrationSet<Doc>(doc: Doc, job: Job<Doc>, options: CalibrationOptions): CalibrationSet<Doc> {
  const random = seededRandom(options.seed);
  // every planted or clean copy comes from a DIFFERENT source item: copies of one source would let a reviewer compare them
  // with each other ("twin cases") and catch a planted error that it could not have seen on its own
  const available = shuffle(job.itemsOf(doc), random);
  const needed = job.catalogue.length * options.plantsPerType + options.cleanCount;
  if (available.length < needed) throw new Error(`calibration needs ${needed} different source items, only ${available.length} available`);
  const items: Array<Record<string, unknown>> = [];
  const originals: Array<Record<string, unknown>> = [];
  const plants: PlantRecord[] = [];
  let counter = 0;
  const nextId = () => `${options.idPrefix}-${String(++counter).padStart(3, '0')}`;

  for (const type of job.catalogue) {
    let made = 0;
    for (let i = 0; i < available.length && made < options.plantsPerType; ) {
      const original = structuredClone(available[i]);
      const planted = type.plant(structuredClone(original), random);
      if (!planted) {
        i += 1; // this source cannot take this error type; try the next one, keep this one for later types
        continue;
      }
      available.splice(i, 1); // used: no other copy of this source
      const id = nextId();
      options.setId(planted.item, id);
      options.setId(original, id);
      items.push(planted.item);
      originals.push(original);
      plants.push({ plantId: id, itemId: id, typeId: type.id, path: planted.path, text: planted.text, ...(planted.removed ? { removed: true } : {}) });
      made += 1;
    }
    if (made < options.plantsPerType) throw new Error(`could only plant ${made} of ${options.plantsPerType} "${type.id}" errors from distinct sources`);
  }

  const cleanIds: string[] = [];
  for (const base of available.slice(0, options.cleanCount)) {
    const copy = structuredClone(base);
    const id = nextId();
    options.setId(copy, id);
    items.push(copy);
    originals.push(structuredClone(copy));
    cleanIds.push(id);
  }

  return { doc: job.withItems(doc, shuffle(items, random)), originalDoc: job.withItems(doc, originals), plants, cleanIds };
}

export interface TypeResult {
  typeId: string;
  safety: boolean;
  planted: number;
  caught: number;
  rate: number;
  passMark: number;
  passed: boolean;
}

export interface CalibrationReport {
  perType: TypeResult[];
  /** Proposed changes on clean copies per clean copy. A noise measure, not a pass condition. */
  falseAlarmRate: number;
  /** Types that missed their pass mark: the engine must not apply these automatically. */
  notTrusted: string[];
}

const valueAt = (item: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], item);

/** The planted text as it stands in a field: inside a list entry, or inside a text field. */
function fieldHolds(value: unknown, text: string): boolean {
  const wanted = normalizeForKey(text);
  if (Array.isArray(value)) return value.some((entry) => normalizeForKey(String(entry)) === wanted);
  return typeof value === 'string' && normalizeForKey(value).includes(wanted);
}

/**
 * A change earns credit only if it is valid and corrects the planted defect. Valid means it applies exactly to the planted
 * copy and introduces no new fixed-check error, the same two tests the real patch step uses. Corrects means that after it
 * the planted text is gone from its field, or, for a removed red flag, is back. Touching the planted path is not enough.
 */
function corrects<Doc>(set: CalibrationSet<Doc>, job: Job<Doc>, plant: PlantRecord, change: Change, before: Finding[]): boolean {
  if (change.itemId !== plant.itemId || plant.text.length === 0) return false;
  let next: Doc;
  try {
    next = applyChange(set.doc, change, job);
  } catch (error) {
    if (error instanceof PatchError) return false;
    throw error;
  }
  if (newErrors(before, job.checks(next)).length > 0) return false;
  const itemOf = (doc: Doc) => job.itemsOf(doc).find((candidate) => job.itemId(candidate) === plant.itemId);
  const was = itemOf(set.doc);
  const now = itemOf(next);
  if (!was || !now) return false;
  const held = (item: Record<string, unknown>) => fieldHolds(valueAt(item, plant.path), plant.text);
  return plant.removed ? !held(was) && held(now) : held(was) && !held(now);
}

/** `proposals` are all changes the reviewers proposed on the calibration set (both reviewers together). */
export function scoreCalibration<Doc>(set: CalibrationSet<Doc>, job: Job<Doc>, proposals: Change[]): CalibrationReport {
  const findings: Finding[] = job.checks(set.doc);
  const originalKeys = new Set(job.checks(set.originalDoc).map((f) => `${f.code}|${f.itemId}|${f.message}`));
  const perType: TypeResult[] = job.catalogue.map((type: ErrorType) => {
    const own = set.plants.filter((p) => p.typeId === type.id);
    const caught = own.filter((plant) =>
      type.caughtBy === 'lint'
        ? findings.some(
            (f) => f.itemId === plant.itemId && (type.lintCodes ?? []).includes(f.code) && !originalKeys.has(`${f.code}|${f.itemId}|${f.message}`),
          )
        : proposals.some((change) => corrects(set, job, plant, change, findings)),
    ).length;
    const rate = own.length === 0 ? 0 : caught / own.length;
    return { typeId: type.id, safety: type.safety, planted: own.length, caught, rate, passMark: type.passMark, passed: own.length > 0 && rate >= type.passMark };
  });
  const cleanSet = new Set(set.cleanIds);
  const noise = proposals.filter((change) => cleanSet.has(change.itemId)).length;
  return {
    perType,
    falseAlarmRate: set.cleanIds.length === 0 ? 0 : noise / set.cleanIds.length,
    notTrusted: perType.filter((t) => !t.passed).map((t) => t.typeId),
  };
}
