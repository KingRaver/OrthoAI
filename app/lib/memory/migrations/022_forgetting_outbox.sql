-- Record cleanup in the same transaction as the change that requires it.
CREATE TRIGGER IF NOT EXISTS queue_conversation_cleanup BEFORE DELETE ON conversations
BEGIN
  INSERT OR IGNORE INTO pending_chroma_deletions (id, kind, target)
  VALUES ('conversation:' || OLD.id, 'conversation', OLD.id);
  DELETE FROM search_queries WHERE conversation_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS queue_excluded_conversation_cleanup AFTER UPDATE OF excluded_from_search ON conversations
WHEN NEW.excluded_from_search = 1 AND OLD.excluded_from_search = 0
BEGIN
  INSERT OR IGNORE INTO pending_chroma_deletions (id, kind, target)
  VALUES ('conversation:' || NEW.id, 'conversation', NEW.id);
END;

CREATE TABLE IF NOT EXISTS pending_lesson_rechecks (
  lesson_id TEXT PRIMARY KEY
);

CREATE TRIGGER IF NOT EXISTS queue_lesson_recheck_after_source_removal AFTER DELETE ON lesson_sources
BEGIN
  INSERT OR IGNORE INTO pending_lesson_rechecks (lesson_id) VALUES (OLD.lesson_id);
END;

CREATE TRIGGER IF NOT EXISTS forget_excluded_patient_sources AFTER UPDATE OF exclude_from_learning ON patient_cases
WHEN NEW.exclude_from_learning = 1
BEGIN
  DELETE FROM lesson_sources WHERE case_id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS queue_lesson_recheck_after_patient_classification AFTER UPDATE OF made_up ON patient_cases
WHEN OLD.made_up <> NEW.made_up
BEGIN
  INSERT OR IGNORE INTO pending_lesson_rechecks (lesson_id)
  SELECT DISTINCT lesson_id FROM lesson_sources WHERE case_id = NEW.id;
END;

-- Finish forgetting sources from exclusions committed by older versions.
DELETE FROM lesson_sources
WHERE case_id IN (SELECT id FROM patient_cases WHERE exclude_from_learning = 1);
