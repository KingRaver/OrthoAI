-- R1-55 (D18, D26, D27): which patients may feed learning.
--   made_up = 1   the operator marked this patient as invented (a recreated or mock case). The default is 0: real.
--   exclude_from_learning = 1   the patient's corrections are not read and do not count toward the group size.
--                               The default is 1, so a real patient is out of learning until someone says otherwise.
-- R1-47 (D5): lesson_sources links a lesson to the patients (and corrections) it was drawn from. It lives here, in the
-- patient store, never in lessons.db, so deleting or excluding a patient can find and remove their part of any lesson.
ALTER TABLE patient_cases ADD COLUMN made_up INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patient_cases ADD COLUMN exclude_from_learning INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS lesson_sources (
  lesson_id TEXT NOT NULL,
  case_id TEXT NOT NULL REFERENCES patient_cases(id) ON DELETE CASCADE,
  correction_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (lesson_id, correction_id)
);
CREATE INDEX IF NOT EXISTS idx_lesson_sources_case ON lesson_sources(case_id);
CREATE INDEX IF NOT EXISTS idx_lesson_sources_lesson ON lesson_sources(lesson_id);
