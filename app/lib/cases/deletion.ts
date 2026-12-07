// app/lib/cases/deletion.ts
// R1-38 (D5, Q20, Q21): deleting a patient deletes their chats, summaries,
// logged question text, search copies and imaging records.

import { getMemoryManager, getStorage } from '@/app/lib/memory';
import { patternRecognizer } from '@/app/lib/learning/patternRecognition';

export interface CaseDeletionPreview {
  caseTitle: string;
  conversations: number;
  messages: number;
  events: number;
  imagingStudies: number;
}

export interface CaseDeletionResult {
  deleted: boolean;
  conversationsDeleted: number;
  /** Conversations whose search copy could not be removed yet; retried until done. */
  searchCopiesPending: number;
  warnings: string[];
}

export function previewCaseDeletion(caseId: string, ownerUserId: string): CaseDeletionPreview | null {
  return getStorage().getCaseDeletionPreview(caseId, ownerUserId);
}

export async function deleteCaseWithChats(caseId: string, ownerUserId: string): Promise<CaseDeletionResult> {
  const storage = getStorage();
  const removed = storage.deleteCaseWithConversations(caseId, ownerUserId);
  if (!removed) {
    return { deleted: false, conversationsDeleted: 0, searchCopiesPending: 0, warnings: [] };
  }

  const warnings: string[] = [];

  try {
    patternRecognizer.deleteThemeFeedbackForConversations(removed.conversationIds);
  } catch (error) {
    warnings.push(
      `Logged question text for this patient could not be removed: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }

  const searchCopies = await getMemoryManager().removeConversationSearchCopies(removed.conversationIds);
  if (searchCopies.pending > 0) {
    warnings.push(
      `The search copy of ${searchCopies.pending} conversation(s) could not be removed yet (${searchCopies.error}). The deletion will be retried until it succeeds.`
    );
  }

  return {
    deleted: true,
    conversationsDeleted: removed.conversationIds.length,
    searchCopiesPending: searchCopies.pending,
    warnings,
  };
}
