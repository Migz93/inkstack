ALTER TABLE hardware_devices ADD COLUMN wake_interval_seconds INTEGER NOT NULL DEFAULT 3600;
ALTER TABLE hardware_devices ADD COLUMN next_wake_at TEXT;
