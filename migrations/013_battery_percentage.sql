ALTER TABLE hardware_devices ADD COLUMN battery_percent INTEGER CHECK (battery_percent BETWEEN 0 AND 100);
ALTER TABLE board_check_ins ADD COLUMN battery_percent INTEGER CHECK (battery_percent BETWEEN 0 AND 100);
