ALTER TABLE ai_connections ADD COLUMN retention_days INTEGER NOT NULL DEFAULT 0 CHECK (retention_days >= 0);

ALTER TABLE ai_image_attempts ADD COLUMN archive_connection_id TEXT;
ALTER TABLE ai_image_attempts ADD COLUMN archive_retention_days INTEGER;
CREATE INDEX ai_image_attempts_archive_pending ON ai_image_attempts(updated_at, id)
  WHERE archive_connection_id IS NOT NULL;

CREATE TABLE ai_image_archive (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16))))
    CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  connection_id TEXT,
  created_at INTEGER NOT NULL,
  retention_days INTEGER NOT NULL CHECK (retention_days >= 0),
  pending_png BLOB,
  retry_after INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX ai_image_archive_by_connection ON ai_image_archive(connection_id);
CREATE INDEX ai_image_archive_pending ON ai_image_archive(created_at, id) WHERE pending_png IS NOT NULL;

-- Cached images predate reliable connection attribution. Preserve them indefinitely.
INSERT INTO ai_image_archive (created_at, retention_days, pending_png)
SELECT COALESCE(unixepoch(updated_at), unixepoch('now')) * 1000, 0, png FROM ai_image_attempts WHERE png IS NOT NULL;

-- If a source is deleted while its cached PNG awaits an archive insert, preserve
-- the paid image first. If the insert still fails, SQLite rolls back the deletion.
CREATE TRIGGER preserve_pending_image_archive BEFORE DELETE ON ai_image_attempts
WHEN OLD.archive_connection_id IS NOT NULL AND OLD.png IS NOT NULL BEGIN
  INSERT INTO ai_image_archive (connection_id, created_at, retention_days, pending_png)
  VALUES (OLD.archive_connection_id, unixepoch(OLD.updated_at) * 1000, OLD.archive_retention_days, OLD.png);
END;
