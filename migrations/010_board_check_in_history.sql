CREATE TABLE board_check_ins (
  id INTEGER PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  reported_at TEXT NOT NULL,
  wifi_rssi INTEGER,
  uptime_seconds INTEGER,
  battery_mv INTEGER,
  next_wake_at TEXT,
  expected_wake_at TEXT
);

CREATE INDEX idx_board_check_ins_device_time ON board_check_ins (device_id, reported_at DESC, id DESC);
CREATE INDEX idx_runs_device_time ON runs (device_id, started_at DESC, id DESC);

-- Keep the earlier wake match without attributing newer telemetry to it.
INSERT INTO board_check_ins (device_id, reported_at, expected_wake_at)
SELECT device_id, previous_wake_check_in_at, previous_expected_wake_at
FROM hardware_devices
WHERE previous_wake_check_in_at IS NOT NULL AND previous_expected_wake_at IS NOT NULL
  AND previous_wake_check_in_at IS NOT last_seen_at;

INSERT INTO board_check_ins (device_id, reported_at, wifi_rssi, uptime_seconds, battery_mv, next_wake_at, expected_wake_at)
SELECT device_id, last_seen_at, wifi_rssi, uptime_seconds, battery_mv, next_wake_at,
  CASE WHEN previous_wake_check_in_at = last_seen_at THEN previous_expected_wake_at END
FROM hardware_devices
WHERE last_seen_at IS NOT NULL;
