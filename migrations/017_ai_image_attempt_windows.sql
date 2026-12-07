CREATE TABLE ai_image_attempts (
  id INTEGER PRIMARY KEY,
  root_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  orientation TEXT NOT NULL,
  window TEXT NOT NULL,
  is_event INTEGER NOT NULL CHECK (is_event IN (0, 1)),
  requested_at INTEGER NOT NULL,
  attempted INTEGER NOT NULL DEFAULT 0 CHECK (attempted IN (0, 1)),
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
  prompt_index INTEGER,
  png BLOB,
  error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  update_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (root_id, source_id, orientation, window)
);

CREATE INDEX ai_image_attempts_by_source ON ai_image_attempts(source_id, update_order DESC, updated_at DESC, id DESC);
CREATE INDEX ai_image_attempts_by_window_time
  ON ai_image_attempts(root_id, source_id, orientation, is_event, requested_at DESC, id DESC);

-- Keep the previous tables available for rollback. Preserve both windows when
-- the newest reservation and the last successful image are distinct.
WITH legacy AS (
  SELECT root_id, source_id, orientation, 0 AS is_event, 'legacy-preparation-error' AS unclaimed_window,
     attempted_window, ready_window, prompt_index, png, error, updated_at
    FROM ai_images WHERE occurrence = 0
  UNION ALL
  SELECT root_id, source_id, orientation, 1, occurrence,
     attempted_window, ready_window, prompt_index, png, error, updated_at
    FROM ai_event_images
)
INSERT INTO ai_image_attempts (
  root_id, source_id, orientation, window, is_event, requested_at, attempted, ready, prompt_index, png, error, updated_at
)
SELECT root_id, source_id, orientation, COALESCE(attempted_window, ready_window, unclaimed_window),
  is_event, unixepoch(updated_at) * 1000, attempted_window IS NOT NULL OR ready_window IS NOT NULL,
  ready_window IS NOT NULL AND (attempted_window IS NULL OR ready_window = attempted_window), prompt_index,
  CASE WHEN attempted_window IS NULL OR ready_window = attempted_window THEN png END, error, updated_at
FROM legacy
UNION ALL
SELECT root_id, source_id, orientation, ready_window, is_event, unixepoch(updated_at) * 1000 - 1,
  1, 1, NULL, png, NULL, updated_at
FROM legacy WHERE attempted_window IS NOT NULL AND ready_window IS NOT NULL AND ready_window <> attempted_window;

CREATE TABLE ai_image_update_sequence (value INTEGER NOT NULL);
INSERT INTO ai_image_update_sequence VALUES (0);

CREATE TRIGGER ai_image_attempt_insert_order AFTER INSERT ON ai_image_attempts BEGIN
  UPDATE ai_image_update_sequence SET value = value + 1;
  UPDATE ai_image_attempts SET update_order = (SELECT value FROM ai_image_update_sequence) WHERE id = NEW.id;
END;

CREATE TRIGGER ai_image_attempt_update_order AFTER UPDATE OF attempted, ready, error ON ai_image_attempts BEGIN
  UPDATE ai_image_update_sequence SET value = value + 1;
  UPDATE ai_image_attempts SET update_order = (SELECT value FROM ai_image_update_sequence) WHERE id = NEW.id;
END;
