ALTER TABLE sources ADD COLUMN calendar_colour TEXT
  CHECK (calendar_colour IS NULL OR (category = 'calendar' AND calendar_colour IN ('red', 'blue', 'green')));
