// app/lib/cases/scope.ts
// R1-04: refuse a request whose patient and conversation do not match,
// before anything is saved, searched or sent to a model.

import { getStorage } from '@/app/lib/memory';
import { getCaseManager } from './index';
import type { PatientCase } from './types';

export type ChatScopeResult =
  | { ok: true; patientCase: PatientCase | null }
  | { ok: false; status: 404 | 409 | 500; error: string };

export function validateChatScope(
  userId: string,
  caseId: string | null | undefined,
  conversationId: string | null | undefined
): ChatScopeResult {
  let patientCase: PatientCase | null = null;

  if (caseId) {
    try {
      patientCase = getCaseManager().getCase(userId, caseId);
    } catch (error) {
      console.error('[Case] Could not load patient details:', error);
      return {
        ok: false,
        status: 500,
        error: 'The patient details could not be loaded, so nothing was sent.',
      };
    }
    if (!patientCase) {
      return { ok: false, status: 404, error: 'Patient case not found.' };
    }
  }

  if (conversationId) {
    const ownership = getStorage().getConversationOwnership(conversationId);
    // R1-53: another user's conversation looks the same as one that does not exist.
    if (!ownership || ownership.ownerUserId !== userId) {
      return { ok: false, status: 404, error: 'Conversation not found.' };
    }
    const expectedOwner = caseId || null;
    if (ownership.ownerCaseId !== expectedOwner) {
      return {
        ok: false,
        status: 409,
        error: ownership.ownerCaseId
          ? 'This conversation belongs to a different patient. Nothing was saved or sent.'
          : 'This conversation belongs to no patient and cannot be used for a patient. Nothing was saved or sent.',
      };
    }
  }

  return { ok: true, patientCase };
}
