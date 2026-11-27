ALTER TABLE sources RENAME COLUMN calendar_colour TO previous_calendar_colour;

ALTER TABLE sources ADD COLUMN calendar_colour TEXT CHECK (
  calendar_colour IS NULL OR (
    category = 'calendar' AND calendar_colour IN ('red', 'orange', 'yellow', 'green', 'sky-blue', 'blue', 'purple', 'black')
  )
);

UPDATE sources SET calendar_colour = previous_calendar_colour WHERE previous_calendar_colour IS NOT NULL;

ALTER TABLE sources DROP COLUMN previous_calendar_colour;
