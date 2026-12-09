-- WAVE1-C (POS.UPDATE.1 / POS.RELEASE.1) — PROPOSED migration, NOT a migration file.
-- Number to be allocated by Group D (next free at time of writing: 055).
-- Must not be applied to local staging without the user's explicit approval.
-- Until applied, Caisty Cloud keeps release metadata in memory
-- (apps/cloud-api/src/lib/posReleases/posReleaseStore.ts), seeded from POS_RELEASES_SEED_FILE.
--
-- Shape mirrors PosRelease in apps/cloud-api/src/lib/posReleases/posReleaseModel.ts.
-- Artifact columns are immutable once inserted (enforced by trigger); a different installer
-- is always a new version.

BEGIN;

CREATE TABLE IF NOT EXISTS pos_releases (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version                     text NOT NULL CHECK (char_length(version) BETWEEN 5 AND 64),
  platform                    text NOT NULL CHECK (platform IN ('windows-x86_64')),
  channel                     text NOT NULL CHECK (channel IN ('stable', 'beta')),
  status                      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'revoked')),
  artifact_url                text NOT NULL CHECK (artifact_url LIKE 'https://%' AND char_length(artifact_url) <= 2048),
  file_name                   text NOT NULL CHECK (file_name ~ '^[A-Za-z0-9._-]{1,200}\.exe$'),
  size_bytes                  bigint NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 1073741824),
  sha256                      text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  signature                   text NOT NULL CHECK (char_length(signature) <= 4096),
  signature_key_id            text NOT NULL CHECK (signature_key_id ~ '^[0-9A-F]{16}$'),
  notes                       text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 10000),
  minimum_os                  text NOT NULL CHECK (char_length(minimum_os) <= 200),
  minimum_updatable_version   text NULL,
  pub_date                    timestamptz NOT NULL,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  created_by_admin_id         uuid NULL REFERENCES admin_users(id),
  updated_by_admin_id         uuid NULL REFERENCES admin_users(id),
  CONSTRAINT pos_releases_platform_version_uq UNIQUE (platform, version)
);

CREATE INDEX IF NOT EXISTS pos_releases_feed_idx
  ON pos_releases (platform, channel, status);

-- Artifact fields are immutable; 'revoked' is final.
CREATE OR REPLACE FUNCTION pos_releases_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.version <> OLD.version OR NEW.platform <> OLD.platform
     OR NEW.artifact_url <> OLD.artifact_url OR NEW.file_name <> OLD.file_name
     OR NEW.size_bytes <> OLD.size_bytes OR NEW.sha256 <> OLD.sha256
     OR NEW.signature <> OLD.signature OR NEW.signature_key_id <> OLD.signature_key_id THEN
    RAISE EXCEPTION 'pos_releases artifact fields are immutable';
  END IF;
  IF OLD.status = 'revoked' AND NEW.status <> 'revoked' THEN
    RAISE EXCEPTION 'pos_releases: revoked is final';
  END IF;
  IF OLD.status = 'published' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'pos_releases: published cannot return to draft';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pos_releases_guard_trg ON pos_releases;
CREATE TRIGGER pos_releases_guard_trg
  BEFORE UPDATE ON pos_releases
  FOR EACH ROW EXECUTE FUNCTION pos_releases_guard();

-- No DELETE for the application role: history of what was offered is kept.
-- (Grant pattern follows AUDIT.DBROLE.1; Group D to align with the current role setup.)
-- GRANT SELECT, INSERT, UPDATE ON pos_releases TO caisty_app;

COMMIT;
