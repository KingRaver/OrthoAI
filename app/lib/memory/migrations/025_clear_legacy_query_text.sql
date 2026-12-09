-- These columns are retained for existing readers. New metrics already write empty text.
UPDATE search_queries SET query = '' WHERE query <> '';
UPDATE retrieval_metrics SET query = '' WHERE query <> '';
PRAGMA wal_checkpoint(TRUNCATE);
