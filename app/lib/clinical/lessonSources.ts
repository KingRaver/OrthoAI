/**
 * The patient-store side of learning (R1-47, R1-55; specs/PRIVATE_LEARNING.md sections 3, 5 and 10).
 * - which corrections may feed a lesson (never an excluded patient's), and whether their patient is marked made-up;
 * - `lesson_sources`: which patients each lesson was drawn from, kept here and never in `lessons.db`;
 * - what is left of a lesson's support after a patient is deleted or excluded.
 * It imports nothing from the lesson store. `app/lib/learning/forgetting.ts` joins the two sides.
 */

import { getStorage } from '@/app/lib/memory';

export interface LearningCorrection {
  correctionId: string;
  caseId: string;
  /** The user who owns the patient (R1-53, D19). */
  ownerUserId?: string | null;
  /** The correction text a lesson may be drafted from. */
  text: string;
  subspecialty: string | null;
  diagnosisTag: string | null;
  madeUp: boolean;
}

export interface LessonSupport {
  lessonId: string;
  /** Distinct patients still counted: not excluded. */
  patients: number;
  /** True if every counted patient is marked made-up (the rehearsal profile may apply). */
  allMadeUp: boolean;
}

const db = () => getStorage().getDatabase();

/**
 * Every correction a lesson may be drafted from. An excluded patient's corrections are not returned, so they cannot
 * reach a draft or the count. The correction is the reviewer's corrected recommendation and the answer it fixes.
 */
export function listLearningCorrections({ recreatedOnly = false }: { recreatedOnly?: boolean } = {}): LearningCorrection[] {
  const rows = db()
    .prepare(
      `SELECT c.id AS id, c.case_id AS case_id, c.source_message AS source_message, c.corrected_recommendation AS corrected,
              c.subspecialty AS subspecialty, c.diagnosis_tag AS diagnosis_tag, p.made_up AS made_up, p.owner_user_id AS owner_user_id
       FROM clinical_learning_corrections c
       JOIN patient_cases p ON p.id = c.case_id
       WHERE p.exclude_from_learning = 0 AND (? = 0 OR p.made_up = 1)
       ORDER BY c.created_at`
    )
    .all(recreatedOnly ? 1 : 0) as Array<{ id: string; case_id: string; source_message: string; corrected: string; subspecialty: string | null; diagnosis_tag: string | null; made_up: number; owner_user_id: string | null }>;
  return rows.map(row => ({
    correctionId: row.id,
    caseId: row.case_id,
    ownerUserId: row.owner_user_id ?? null,
    text: `${row.source_message}\n${row.corrected}`,
    subspecialty: row.subspecialty,
    diagnosisTag: row.diagnosis_tag,
    madeUp: row.made_up === 1,
  }));
}

/** Record which corrections a lesson was drawn from. Refuses a correction of an excluded patient. */
export function recordLessonSources(lessonId: string, correctionIds: readonly string[], now: Date = new Date()): void {
  const insert = db().prepare(`INSERT OR IGNORE INTO lesson_sources (lesson_id, case_id, correction_id, created_at) VALUES (?, ?, ?, ?)`);
  const find = db().prepare(
    `SELECT c.case_id AS case_id, p.exclude_from_learning AS excluded
     FROM clinical_learning_corrections c JOIN patient_cases p ON p.id = c.case_id WHERE c.id = ?`
  );
  const tx = db().transaction(() => {
    for (const correctionId of correctionIds) {
      const row = find.get(correctionId) as { case_id: string; excluded: number } | undefined;
      if (!row) throw new Error('A source correction does not exist.');
      if (row.excluded !== 0) throw new Error('A source correction belongs to a patient who is excluded from learning.');
      insert.run(lessonId, row.case_id, correctionId, now.toISOString());
    }
  });
  tx();
}

/** The support each lesson still has: distinct patients that are not excluded, and whether they are all made-up. */
export function lessonSupport(): LessonSupport[] {
  const rows = db()
    .prepare(
      `SELECT s.lesson_id AS lesson_id, COUNT(DISTINCT s.case_id) AS patients, MIN(p.made_up) AS min_made_up
       FROM lesson_sources s JOIN patient_cases p ON p.id = s.case_id
       WHERE p.exclude_from_learning = 0
       GROUP BY s.lesson_id`
    )
    .all() as Array<{ lesson_id: string; patients: number; min_made_up: number }>;
  return rows.map(row => ({ lessonId: row.lesson_id, patients: row.patients, allMadeUp: row.min_made_up === 1 }));
}

/** Lessons that have any source rows at all (so a lesson whose rows are all gone can be told from one that never had any). */
export function lessonsWithSources(): Set<string> {
  const rows = db().prepare(`SELECT DISTINCT lesson_id FROM lesson_sources`).all() as Array<{ lesson_id: string }>;
  return new Set(rows.map(row => row.lesson_id));
}

/** Turning exclusion on removes the patient's part of every lesson (R1-55, R1-47). */
export function removePatientFromLessons(caseId: string): number {
  return db().prepare(`DELETE FROM lesson_sources WHERE case_id = ?`).run(caseId).changes;
}

/** The corrections a lesson was drawn from, for checking an edit against them. Excluded patients are never returned. */
export function correctionsForLesson(lessonId: string): LearningCorrection[] {
  const rows = db()
    .prepare(
      `SELECT c.id AS id, c.case_id AS case_id, c.source_message AS source_message, c.corrected_recommendation AS corrected,
              c.subspecialty AS subspecialty, c.diagnosis_tag AS diagnosis_tag, p.made_up AS made_up, p.owner_user_id AS owner_user_id
       FROM lesson_sources s
       JOIN clinical_learning_corrections c ON c.id = s.correction_id
       JOIN patient_cases p ON p.id = c.case_id
       WHERE s.lesson_id = ? AND p.exclude_from_learning = 0
       ORDER BY c.created_at`
    )
    .all(lessonId) as Array<{ id: string; case_id: string; source_message: string; corrected: string; subspecialty: string | null; diagnosis_tag: string | null; made_up: number; owner_user_id: string | null }>;
  return rows.map(row => ({
    correctionId: row.id,
    caseId: row.case_id,
    ownerUserId: row.owner_user_id ?? null,
    text: `${row.source_message}\n${row.corrected}`,
    subspecialty: row.subspecialty,
    diagnosisTag: row.diagnosis_tag,
    madeUp: row.made_up === 1,
  }));
}

/** Durable work in the patient store; only lesson IDs cross the store boundary. */
export function pendingLessonRechecks(): Set<string> {
  const rows = db().prepare('SELECT lesson_id FROM pending_lesson_rechecks').all() as Array<{ lesson_id: string }>;
  return new Set(rows.map(row => row.lesson_id));
}

export function lessonRecheckPending(id: string): boolean {
  return db().prepare('SELECT 1 FROM pending_lesson_rechecks WHERE lesson_id = ?').get(id) !== undefined;
}

export function finishLessonRecheck(id: string): void {
  db().prepare('DELETE FROM pending_lesson_rechecks WHERE lesson_id = ?').run(id);
}
