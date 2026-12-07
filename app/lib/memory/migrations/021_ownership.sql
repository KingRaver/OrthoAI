-- R1-53: every patient, chat, imaging study and uploaded document belongs to one user.
-- The column is nullable so the migration can run on data saved before login. The application
-- refuses to start the patient store while any of these owners is empty: the operator runs
-- `npm run auth:users -- create <name> --role clinician --claim-existing` to give the old data to
-- one user. There is no foreign key to `users` on purpose: owners only ever come from a signed-in
-- session, and the rows must survive a user being disabled.

ALTER TABLE patient_cases ADD COLUMN owner_user_id TEXT;
ALTER TABLE conversations ADD COLUMN owner_user_id TEXT;
ALTER TABLE imaging_studies ADD COLUMN owner_user_id TEXT;
ALTER TABLE knowledge_documents ADD COLUMN owner_user_id TEXT;

CREATE INDEX IF NOT EXISTS idx_patient_cases_owner_user ON patient_cases(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_conversations_owner_user ON conversations(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_imaging_studies_owner_user ON imaging_studies(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_documents_owner_user ON knowledge_documents(owner_user_id);
