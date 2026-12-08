-- RECEIPT.PRESENTATION.CLOUD.1: historical receipt presentation (append-only).
-- Additive only. Depends on pos_receipts, orgs, devices and the AUDIT.DBROLE.1
-- roles (caisty_owner / caisty_migrator / caisty_app).
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 049_receipt_presentation_snapshots.sql
-- Never to production in this package. Verify with 049_verify.sql; roll back
-- with 049_receipt_presentation_snapshots.down.sql.
--
-- pos_receipt_presentation_snapshots — one row per receipt: the company
-- identity, footer texts, logo/footer image references (SHA-256), station code
-- and name, and queue number frozen by the selling POS at checkout. No money
-- fields and no seller (the verified seller stays in pos_receipt_events).
-- Written once by the API for a receipt of the same organization and the same
-- selling device (enforced below); never updated.
--
-- org_receipt_assets — logo / footer images, content-addressed per
-- organization. The key is the SHA-256 of the canonical data URL
-- `data:<mime>;base64,<base64>` (the POS reference format) and is recomputed
-- by the database on insert; a mismatch is rejected. PNG, JPEG, WebP only,
-- at most 512 KiB.
--
-- Append-only: UPDATE, DELETE and TRUNCATE are rejected by triggers; the only
-- exception is the ON DELETE CASCADE from orgs / pos_receipts when an entire
-- organization is removed (test cleanup, seed). Same limits as 048: triggers do
-- not restrain the owner or a superuser; the API connects as caisty_app with
-- SELECT/INSERT only on both tables.
--
-- No backfill: receipts synced before this migration keep no row and stay
-- "not recorded" in every view.

CREATE TABLE IF NOT EXISTS pos_receipt_presentation_snapshots (
  receipt_id UUID PRIMARY KEY REFERENCES pos_receipts(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  source_device_id UUID NOT NULL,
  schema_version SMALLINT NOT NULL,
  snapshot JSONB NOT NULL,
  snapshot_sha256 CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pos_receipt_presentation_version_chk CHECK (schema_version = 1),
  CONSTRAINT pos_receipt_presentation_object_chk CHECK (jsonb_typeof(snapshot) = 'object'),
  CONSTRAINT pos_receipt_presentation_size_chk CHECK (octet_length(snapshot::text) <= 16384),
  CONSTRAINT pos_receipt_presentation_sha_chk CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_pos_receipt_presentation_org
  ON pos_receipt_presentation_snapshots (org_id);

CREATE TABLE IF NOT EXISTS org_receipt_assets (
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  sha256 CHAR(64) NOT NULL,
  mime_type VARCHAR(16) NOT NULL,
  byte_size INTEGER NOT NULL,
  bytes BYTEA NOT NULL,
  uploaded_by_device_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, sha256),
  CONSTRAINT org_receipt_assets_sha_chk CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT org_receipt_assets_mime_chk
    CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
  CONSTRAINT org_receipt_assets_size_chk
    CHECK (byte_size BETWEEN 1 AND 524288 AND octet_length(bytes) = byte_size)
);

-- Cross-organization / cross-device protection, enforced by the database.
CREATE OR REPLACE FUNCTION pos_receipt_presentation_check_owner()
RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pos_receipts r
    WHERE r.id = NEW.receipt_id
      AND r.org_id = NEW.org_id
      AND r.device_id = NEW.source_device_id
  ) THEN
    RAISE EXCEPTION 'presentation does not belong to the receipt organization and selling device'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Content addressing: the key must be the SHA-256 of the canonical data URL.
CREATE OR REPLACE FUNCTION org_receipt_assets_check_hash()
RETURNS trigger AS $$
BEGIN
  IF NEW.sha256 <> encode(sha256(convert_to(
       'data:' || NEW.mime_type || ';base64,' ||
       translate(encode(NEW.bytes, 'base64'), E'\n', ''), 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'asset hash does not match its content'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION receipt_presentation_append_only()
RETURNS trigger AS $$
BEGIN
  -- Depth > 1: the row change comes from an ON DELETE CASCADE (org removal).
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% is append-only (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pos_receipt_presentation_owner ON pos_receipt_presentation_snapshots;
CREATE TRIGGER trg_pos_receipt_presentation_owner
  BEFORE INSERT ON pos_receipt_presentation_snapshots
  FOR EACH ROW EXECUTE FUNCTION pos_receipt_presentation_check_owner();

DROP TRIGGER IF EXISTS trg_pos_receipt_presentation_append_only ON pos_receipt_presentation_snapshots;
CREATE TRIGGER trg_pos_receipt_presentation_append_only
  BEFORE UPDATE OR DELETE ON pos_receipt_presentation_snapshots
  FOR EACH ROW EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_pos_receipt_presentation_no_truncate ON pos_receipt_presentation_snapshots;
CREATE TRIGGER trg_pos_receipt_presentation_no_truncate
  BEFORE TRUNCATE ON pos_receipt_presentation_snapshots
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_org_receipt_assets_hash ON org_receipt_assets;
CREATE TRIGGER trg_org_receipt_assets_hash
  BEFORE INSERT ON org_receipt_assets
  FOR EACH ROW EXECUTE FUNCTION org_receipt_assets_check_hash();

DROP TRIGGER IF EXISTS trg_org_receipt_assets_append_only ON org_receipt_assets;
CREATE TRIGGER trg_org_receipt_assets_append_only
  BEFORE UPDATE OR DELETE ON org_receipt_assets
  FOR EACH ROW EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_org_receipt_assets_no_truncate ON org_receipt_assets;
CREATE TRIGGER trg_org_receipt_assets_no_truncate
  BEFORE TRUNCATE ON org_receipt_assets
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_presentation_append_only();

-- Runtime role: SELECT and INSERT only (AUDIT.DBROLE.1 migration template).
REVOKE ALL ON pos_receipt_presentation_snapshots, org_receipt_assets FROM PUBLIC;
REVOKE ALL ON pos_receipt_presentation_snapshots, org_receipt_assets FROM caisty_app;
GRANT SELECT, INSERT ON pos_receipt_presentation_snapshots, org_receipt_assets TO caisty_app;
REVOKE ALL ON FUNCTION pos_receipt_presentation_check_owner() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_receipt_assets_check_hash() FROM PUBLIC;
REVOKE ALL ON FUNCTION receipt_presentation_append_only() FROM PUBLIC;
