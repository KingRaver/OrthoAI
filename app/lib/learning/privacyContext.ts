/**
 * Builds what the privacy check needs for one lesson (R1-43). This file owns both stores, which is why it is here and not in
 * `app/lib/lessons/`: it reads the patient side (corrections, who is excluded, which words patients use), the published records,
 * and starts the local detector. Anything it cannot get makes the check fail closed.
 */

import { listLearningCorrections, type LearningCorrection } from '@/app/lib/clinical/lessonSources';
import { getStorage } from '@/app/lib/memory';
import { startDetectorClient, type DetectorClient } from '@/app/lib/lessons/detectorClient';
import type { DetectedEntity, LocalDetector } from '@/app/lib/lessons/detector';
import type { PrivacyStackContext } from '@/app/lib/lessons/privacyStack';
import type { DraftContext } from '@/app/lib/lessons/validator';
import { buildVocabulary, loadNames, wordsOf } from '@/app/lib/lessons/wordLists';
import { checkApprovedGuidance } from './guidance';

let detectorPromise: Promise<DetectorClient> | null = null;

/** The local detector, started on first use and shared. If it cannot start, every call rejects (the lesson is refused). */
export function sharedDetector(): LocalDetector {
  return async (text: string): Promise<DetectedEntity[]> => {
    detectorPromise ??= startDetectorClient().catch(error => {
      detectorPromise = null; // try again next time
      throw error;
    });
    return (await detectorPromise).detect(text);
  };
}

export function stopSharedDetector(): void {
  void detectorPromise?.then(client => client.close()).catch(() => undefined);
  detectorPromise = null;
}

/** Published records the app holds: id, title and abstract. */
export function publishedRecords(): Array<{ id: string; title: string; abstract: string }> {
  const rows = getStorage()
    .getDatabase()
    .prepare(`SELECT id, title, abstract_text FROM knowledge_evidence ORDER BY evidence_score DESC, id`)
    .all() as Array<{ id: string; title: string; abstract_text: string | null }>;
  return rows.map(row => ({ id: row.id, title: row.title, abstract: row.abstract_text ?? '' }));
}

export function publishedSourceExists(id: string): boolean {
  return getStorage().getDatabase().prepare(`SELECT 1 FROM knowledge_evidence WHERE id = ?`).get(id) !== undefined;
}

export interface ContextOptions {
  /** The corrections the lesson was drawn from. */
  sources: readonly LearningCorrection[];
  origin?: 'patients' | 'benchmark';
  detector?: LocalDetector;
  rehearsalMinPatients?: number;
  /** Replace the vocabulary (for tests). */
  vocabulary?: ReadonlySet<string>;
}

/** The privacy stack's inputs for one lesson. */
export function buildPrivacyContext(options: ContextOptions): PrivacyStackContext {
  if (options.sources.some(source => !source.madeUp)) throw new Error('Learning requires recreated cases.');
  // How many different patients use each word, over every correction that may feed learning.
  const patientsByWord = new Map<string, Set<string>>();
  for (const correction of listLearningCorrections({ recreatedOnly: true })) {
    for (const word of new Set(wordsOf(correction.text))) {
      let set = patientsByWord.get(word);
      if (!set) patientsByWord.set(word, (set = new Set()));
      set.add(correction.caseId);
    }
  }
  const db = getStorage().getDatabase();
  const excluded = new Set((db.prepare(`SELECT id FROM patient_cases WHERE exclude_from_learning = 1`).all() as Array<{ id: string }>).map(row => row.id));
  return {
    origin: options.origin ?? 'patients',
    names: loadNames(),
    vocabulary: options.vocabulary ?? buildVocabulary(publishedRecords().map(record => `${record.title} ${record.abstract}`)),
    sourceCorrections: options.sources.map(source => ({ patientId: source.caseId, text: source.text, madeUp: source.madeUp })),
    patientsWithWord: word => patientsByWord.get(word)?.size ?? 0,
    excludedPatients: excluded,
    detector: options.detector ?? sharedDetector(),
    maxCloseness: null, // the meaning check is off (M29)
    rehearsalMinPatients: options.rehearsalMinPatients,
  };
}

/** What `validateDraft` needs: the offered published records, a lookup, and the privacy check built from the context. */
export function toDraftContext(offeredSources: readonly string[], privacyCheck: DraftContext['privacyCheck']): DraftContext {
  return {
    offeredSources,
    sourceExists: publishedSourceExists,
    privacyCheck: async (draft, citations) => {
      const privacy = await privacyCheck(draft, citations);
      return privacy.ok ? checkApprovedGuidance(draft, citations) : privacy;
    },
  };
}
