/**
 * Privacy check layer L3: a local de-identification detector (R1-43; chosen by the operator on 2026-12-07: OpenMed).
 * This file is only the shape a detector must have and how its findings are judged. The detector itself runs on this computer
 * (a small local helper), and a missing or failing detector rejects the lesson, never passes it.
 */

export interface DetectedEntity {
  /** The detector's own label, for example `PERSON` or `DATE`. */
  label: string;
  start: number;
  end: number;
}

/** Finds identifiers in a text. Must run locally. May throw or reject if it cannot run. */
export type LocalDetector = (text: string) => Promise<DetectedEntity[]>;

/** A short safe code from a detector label: lowercase letters, digits and underscores only. */
export function labelCode(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'entity';
}
