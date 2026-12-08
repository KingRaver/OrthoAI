-- Existing rows have no approval. Request payload fields cannot populate this column.
ALTER TABLE knowledge_sync_jobs ADD COLUMN query_approval TEXT;
