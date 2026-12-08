CREATE TABLE ai_event_images (
  root_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  orientation TEXT NOT NULL,
  occurrence TEXT NOT NULL,
  attempted_window TEXT,
  ready_window TEXT,
  prompt_index INTEGER,
  png BLOB,
  error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (root_id, source_id, orientation, occurrence)
);

CREATE INDEX ai_event_images_source_updated ON ai_event_images(source_id, updated_at DESC);

-- Preserve the last saved image even if a newer event had already reserved this slot.
INSERT INTO ai_event_images (root_id, source_id, orientation, occurrence, attempted_window, ready_window, prompt_index, png, updated_at)
SELECT root_id, source_id, orientation, ready_window, ready_window, ready_window, prompt_index, png, updated_at
FROM ai_images WHERE occurrence = 1 AND ready_window IS NOT NULL AND ready_window IS NOT attempted_window;

INSERT INTO ai_event_images (root_id, source_id, orientation, occurrence, attempted_window, ready_window, prompt_index, png, error, updated_at)
SELECT root_id, source_id, orientation, attempted_window, attempted_window,
       CASE WHEN ready_window = attempted_window THEN ready_window END, prompt_index,
       CASE WHEN ready_window = attempted_window THEN png END, error, updated_at
FROM ai_images WHERE occurrence = 1 AND attempted_window IS NOT NULL;
