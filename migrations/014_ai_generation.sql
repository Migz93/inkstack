CREATE TABLE ai_connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider TEXT NOT NULL,
  api_key TEXT NOT NULL,
  model TEXT NOT NULL,
  quality TEXT NOT NULL,
  monthly_limit INTEGER NOT NULL CHECK (monthly_limit >= 0)
);

CREATE TABLE ai_usage (
  connection_id TEXT NOT NULL REFERENCES ai_connections(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  requests INTEGER NOT NULL,
  PRIMARY KEY (connection_id, month)
);

CREATE TABLE ai_images (
  root_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  orientation TEXT NOT NULL,
  occurrence INTEGER NOT NULL CHECK (occurrence IN (0, 1)),
  attempted_window TEXT,
  ready_window TEXT,
  prompt_index INTEGER,
  png BLOB,
  error TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (root_id, source_id, orientation, occurrence)
);

CREATE INDEX ai_images_source_updated ON ai_images(source_id, updated_at DESC);
