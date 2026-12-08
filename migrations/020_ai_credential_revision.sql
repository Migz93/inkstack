ALTER TABLE ai_connections ADD COLUMN credential_revision TEXT NOT NULL DEFAULT '';
UPDATE ai_connections SET credential_revision = lower(hex(randomblob(16)));

CREATE TRIGGER ai_credential_revision_on_insert AFTER INSERT ON ai_connections
WHEN NEW.credential_revision = '' BEGIN
  UPDATE ai_connections SET credential_revision = lower(hex(randomblob(16))) WHERE id = NEW.id;
END;

CREATE TRIGGER ai_credential_revision_on_replace AFTER UPDATE OF api_key ON ai_connections
WHEN OLD.api_key IS NOT NEW.api_key BEGIN
  UPDATE ai_connections SET credential_revision = lower(hex(randomblob(16))) WHERE id = NEW.id;
END;

-- Previous versions fingerprinted the encrypted envelope. Confirm any
-- existing rejection once using the new revision instead of keeping the hash.
UPDATE ai_image_attempts SET rejected_credential = NULL WHERE rejected_credential IS NOT NULL;
