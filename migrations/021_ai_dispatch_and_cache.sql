ALTER TABLE ai_image_attempts ADD COLUMN dispatch_connection_id TEXT;
ALTER TABLE ai_image_attempts ADD COLUMN cache_namespace TEXT;

CREATE INDEX ai_image_attempts_dispatching ON ai_image_attempts(dispatch_connection_id)
  WHERE attempted = 1 AND ready = 0 AND error IS NULL;
