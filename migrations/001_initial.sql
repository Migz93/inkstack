-- Initial schema for InkStack

-- Users table
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Devices table
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  schedule_mode TEXT NOT NULL DEFAULT 'global',
  schedule_cron TEXT,
  default_font_family TEXT NOT NULL DEFAULT 'sans-serif',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Screens table
CREATE TABLE IF NOT EXISTS screens (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  template_id TEXT NOT NULL,
  template_settings_json TEXT NOT NULL DEFAULT '{}',
  font_family_override TEXT,
  base_body_font_px INTEGER NOT NULL DEFAULT 24,
  public_token TEXT NOT NULL UNIQUE,
  eink_processing_enabled INTEGER NOT NULL DEFAULT 0,
  flip_output INTEGER NOT NULL DEFAULT 0,
  flip_preview INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_screens_device_id ON screens(device_id);
CREATE INDEX IF NOT EXISTS idx_screens_public_token ON screens(public_token);

-- Sources table
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  category TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Screen source links table
CREATE TABLE IF NOT EXISTS screen_source_links (
  screen_id TEXT NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
  slot_id TEXT NOT NULL,
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (screen_id, slot_id, source_id)
);

CREATE INDEX IF NOT EXISTS idx_screen_source_links_screen_id ON screen_source_links(screen_id);

-- Runs table (generation history)
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_runs_device_id ON runs(device_id);
CREATE INDEX IF NOT EXISTS idx_runs_started_at ON runs(started_at);

-- Run assets table
CREATE TABLE IF NOT EXISTS run_assets (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  screen_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  PRIMARY KEY (run_id, screen_id)
);

-- Settings table (key-value store)
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

-- Plugin enablement table
CREATE TABLE IF NOT EXISTS plugin_enablement (
  plugin_id TEXT NOT NULL,
  plugin_type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (plugin_id, plugin_type)
);

-- Insert default settings
INSERT OR IGNORE INTO settings (key, value_json) VALUES
  ('globalCron', '"0 */6 * * *"'),
  ('generateOnStartup', 'true'),
  ('historyRetentionDays', '7'),
  ('historyMaxRunsPerDevice', '10'),
  ('locale', '"auto"'),
  ('timezone', '"auto"'),
  ('allowCustomProviders', 'false'),
  ('allowCustomTemplates', 'false');
