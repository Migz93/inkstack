UPDATE devices
SET default_font_family = CASE lower(trim(default_font_family))
  WHEN 'serif' THEN 'Bitter'
  ELSE 'sans-serif'
END
WHERE lower(trim(default_font_family)) IN ('source sans 3', 'inter', 'serif');

UPDATE screens
SET font_family_override = CASE lower(trim(font_family_override))
  WHEN 'serif' THEN 'Bitter'
  ELSE NULL
END
WHERE lower(trim(font_family_override)) IN ('source sans 3', 'inter', 'serif');
