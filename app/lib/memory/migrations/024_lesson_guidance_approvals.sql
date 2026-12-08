CREATE TABLE IF NOT EXISTS lesson_guidance_approvals (
  evidence_id TEXT PRIMARY KEY REFERENCES knowledge_evidence(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  sentence_indices TEXT NOT NULL CHECK (json_valid(sentence_indices) AND json_type(sentence_indices) = 'array'),
  revision TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
