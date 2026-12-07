/**
 * Privacy check layer L5: group size (R1-43, D11, D19; specs/PRIVATE_LEARNING.md sections 7.1 and 12).
 * A lesson drawn from patients' corrections needs at least 7 different patients of one user, not counting excluded
 * patients, and no one patient may supply more than half of the supporting corrections.
 */

import { MIN_PATIENTS_FOR_SHARED_LEARNING } from '@/app/lib/learning/limits';

export interface SupportingCorrection {
  patientId: string;
}

export type GroupVerdict = { ok: true } | { ok: false; layer: 'L5'; code: string };

export function checkGroupSize(
  supporting: readonly SupportingCorrection[],
  excludedPatients: ReadonlySet<string>,
  minPatients = MIN_PATIENTS_FOR_SHARED_LEARNING
): GroupVerdict {
  const counted = supporting.filter(correction => !excludedPatients.has(correction.patientId));
  const perPatient = new Map<string, number>();
  for (const { patientId } of counted) perPatient.set(patientId, (perPatient.get(patientId) ?? 0) + 1);
  if (perPatient.size < minPatients) return { ok: false, layer: 'L5', code: 'group_too_small' };
  const most = Math.max(...perPatient.values());
  if (most * 2 > counted.length) return { ok: false, layer: 'L5', code: 'one_patient_dominates' };
  return { ok: true };
}
