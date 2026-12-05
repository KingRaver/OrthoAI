-- R1-02: a conversation has at most one owner (a patient case), stored on the
-- conversation itself. Deleting a patient never turns a chat into a no-patient
-- chat: the plain foreign key refuses the delete while chats still point at it,
-- so the application must delete the patient's chats first (D5, R1-38).

ALTER TABLE conversations ADD COLUMN owner_case_id TEXT REFERENCES patient_cases(id);
ALTER TABLE conversations ADD COLUMN excluded_from_search INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_conversations_owner_case_id ON conversations(owner_case_id);

-- Backfill: a conversation linked to exactly one patient is owned by that patient.
UPDATE conversations
SET owner_case_id = (
  SELECT MIN(cc.case_id) FROM case_conversations cc WHERE cc.conversation_id = conversations.id
)
WHERE id IN (
  SELECT conversation_id FROM case_conversations
  GROUP BY conversation_id
  HAVING COUNT(DISTINCT case_id) = 1
);

-- A conversation linked to two or more patients has no safe owner: keep it
-- saved, but out of every search.
UPDATE conversations
SET excluded_from_search = 1
WHERE id IN (
  SELECT conversation_id FROM case_conversations
  GROUP BY conversation_id
  HAVING COUNT(DISTINCT case_id) > 1
);

-- D13: every conversation saved before this migration that has no patient
-- stays saved and is kept out of search. Chats created after this migration
-- without a patient are not excluded.
UPDATE conversations
SET excluded_from_search = 1
WHERE owner_case_id IS NULL;

-- R1-38: search-query log rows can be tied to the conversation that made them,
-- so they can be deleted with the patient. Older rows have no link.
ALTER TABLE search_queries ADD COLUMN conversation_id TEXT;
CREATE INDEX IF NOT EXISTS idx_search_queries_conversation_id ON search_queries(conversation_id);

-- R1-11 / R1-38: search-copy deletions that did not finish (for example Chroma
-- was off) are kept here and retried until they succeed.
CREATE TABLE IF NOT EXISTS pending_chroma_deletions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('document', 'conversation')),
  target TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  UNIQUE (kind, target)
);
