ALTER TABLE devices ADD COLUMN smart_generation INTEGER NOT NULL DEFAULT 0 CHECK (smart_generation IN (0, 1));
ALTER TABLE hardware_devices ADD COLUMN smart_generation_attempted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hardware_devices ADD COLUMN previous_expected_wake_at TEXT;
ALTER TABLE hardware_devices ADD COLUMN previous_wake_check_in_at TEXT;
