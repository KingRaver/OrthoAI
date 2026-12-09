/** What a job plugs into the engine. One job = one kind of material (cases, outputs, adversarial inputs). */
import type { Change, DecisionPolicy } from './core';

export interface Finding {
  code: string;
  severity: 'error' | 'warn';
  itemId?: string;
  path?: string;
  message: string;
  /** Extra context for a person (for example an example word). NOT part of the finding's identity, so it may change between runs. */
  detail?: string;
}

/** One kind of mistake the job must be able to catch. Written down BEFORE the first run, together with its pass mark. */
export interface ErrorType {
  id: string;
  description: string;
  /** True for patient-safety types: they get the higher pass mark and are never applied automatically if they miss it. */
  safety: boolean;
  /** Share of planted errors of this type that must be caught (reviewers for "review" types, fixed checks for "lint"). */
  passMark: number;
  /** "lint": the job's fixed checks must find it. "review": the reviewer panel must propose a change for it. */
  caughtBy: 'lint' | 'review';
  /** Finding codes that count as a catch, for "lint" types. */
  lintCodes?: string[];
  /** Returns a copy of the item with exactly one planted error, plus where it is. Returns null if it cannot be planted. */
  plant(item: Record<string, unknown>, random: () => number): PlantedError | null;
}

export interface PlantedError {
  item: Record<string, unknown>;
  /** Dot path of the damaged field and the text that was planted (or removed), used to decide whether a reviewer caught it. */
  path: string;
  text: string;
  /** True when `text` was taken OUT of the item (a removed red flag), so a correcting change must put it back. */
  removed?: boolean;
}

export interface Job<Doc> {
  name: string;
  /** The array of items in the document, by reference. */
  itemsOf(doc: Doc): Array<Record<string, unknown>>;
  itemId(item: Record<string, unknown>): string;
  /** Builds a document of the same shape from items (used for calibration copies and batches). */
  withItems(doc: Doc, items: Array<Record<string, unknown>>): Doc;
  /** Fixed checks. Run before the loop, after every change, and on planted copies. */
  checks(doc: Doc): Finding[];
  policy: DecisionPolicy;
  /** Changes the user must always see in the audit list (never sampled). */
  highRisk(change: Change): boolean;
  auditSampleRate: number;
  auditSampleMin: number;
  catalogue: ErrorType[];
  /** Items the loop may review and change. Anything else is read-only (for example the v1 cases, which stay unchanged). Default: all. */
  reviewable?(item: Record<string, unknown>): boolean;
  /** How many items go in one reviewer batch. */
  batchSize: number;
  /** Text the reviewers are given about the job and the format of their reply. */
  reviewerBrief: string;
  /** Maps a field name a reviewer used loosely (for example "procedure") to the real dot path ("input.procedure"). Unknown paths are returned unchanged. */
  normalizePath?(path: string): string;
  /** What one item looks like to a reviewer. Must not include anything the job hides (for example model answers or scores). */
  renderItem(item: Record<string, unknown>): string;
  calibration: {
    idPrefix: string;
    /** Keeps only the items the planted errors may be built from (for example new cases, not v1). */
    sourceOf(doc: Doc): Doc;
    /** Gives a copy its neutral id. */
    setId(item: Record<string, unknown>, id: string): void;
  };
}
