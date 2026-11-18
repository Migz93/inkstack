CREATE TABLE IF NOT EXISTS hardware_devices (
  device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  board_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_seen_at TEXT,
  firmware_version TEXT,
  wifi_rssi INTEGER,
  uptime_seconds INTEGER,
  battery_mv INTEGER
);

CREATE TABLE IF NOT EXISTS hardware_outputs (
  device_id TEXT NOT NULL REFERENCES hardware_devices(device_id) ON DELETE CASCADE,
  output_id TEXT NOT NULL,
  screen_id TEXT REFERENCES screens(id) ON DELETE SET NULL,
  download_status TEXT,
  reported_at TEXT,
  PRIMARY KEY (device_id, output_id)
);
