-- RECEIPT.BRANDING.CLOUD.1: organization-wide receipt branding (one current
-- configuration per organization, versioned, with an append-only history).
-- Additive only. Depends on orgs, customers, the 049 table org_receipt_assets
-- and the AUDIT.DBROLE.1 roles (caisty_owner / caisty_migrator / caisty_app).
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 050_org_receipt_branding.sql
-- Never to production in this package. Verify with 050_verify.sql; roll back
-- with 050_org_receipt_branding.down.sql.
--
-- org_receipt_branding — the CURRENT branding of an organization: logo and
-- custom footer QR / image (references into org_receipt_assets, same org,
-- enforced by composite foreign keys), footer note and promotional text.
-- No row = not configured: devices keep their local branding (no default is
-- chosen from any device). Version 1 on insert, +1 on every update (optimistic
-- concurrency in the API: UPDATE ... WHERE version = expected).
--
-- org_receipt_branding_history — every version ever saved, written by the
-- database itself (trigger, SECURITY DEFINER); append-only.
--
-- Historical receipts are untouched: each receipt keeps its own frozen
-- presentation (049); branding changes apply to future receipts only.
-- No backfill: no organization gets a branding row from this migration.

CREATE TABLE IF NOT EXISTS org_receipt_branding (
  org_id UUID PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  logo_sha256 CHAR(64),
  footer_image_sha256 CHAR(64),
  footer_note VARCHAR(500),
  footer_promo_text VARCHAR(500),
  updated_by_customer_id UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT org_receipt_branding_version_chk CHECK (version >= 1),
  CONSTRAINT org_receipt_branding_logo_sha_chk CHECK (logo_sha256 IS NULL OR logo_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT org_receipt_branding_footer_sha_chk
    CHECK (footer_image_sha256 IS NULL OR footer_image_sha256 ~ '^[0-9a-f]{64}$'),
  -- Images must be assets of the SAME organization (tenant isolation).
  CONSTRAINT org_receipt_branding_logo_fk FOREIGN KEY (org_id, logo_sha256)
    REFERENCES org_receipt_assets(org_id, sha256),
  CONSTRAINT org_receipt_branding_footer_fk FOREIGN KEY (org_id, footer_image_sha256)
    REFERENCES org_receipt_assets(org_id, sha256)
);

CREATE TABLE IF NOT EXISTS org_receipt_branding_history (
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  logo_sha256 CHAR(64),
  footer_image_sha256 CHAR(64),
  footer_note VARCHAR(500),
  footer_promo_text VARCHAR(500),
  updated_by_customer_id UUID,
  updated_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, version)
);

-- Version rules: 1 on insert, exactly +1 on update; the organization never changes.
CREATE OR REPLACE FUNCTION org_receipt_branding_versioning()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 THEN
      RAISE EXCEPTION 'receipt branding starts at version 1' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.org_id <> OLD.org_id THEN
      RAISE EXCEPTION 'receipt branding organization cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'receipt branding version must increase by one' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- History row for every saved version. SECURITY DEFINER: the runtime role has
-- no INSERT on the history table, so only this trigger can write it.
CREATE OR REPLACE FUNCTION org_receipt_branding_record_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO org_receipt_branding_history (
    org_id, version, logo_sha256, footer_image_sha256, footer_note,
    footer_promo_text, updated_by_customer_id, updated_at
  ) VALUES (
    NEW.org_id, NEW.version, NEW.logo_sha256, NEW.footer_image_sha256, NEW.footer_note,
    NEW.footer_promo_text, NEW.updated_by_customer_id, NEW.updated_at
  );
  RETURN NULL;
END;
$$;

-- No DELETE / TRUNCATE (only the cascade of an entire organization removal).
CREATE OR REPLACE FUNCTION org_receipt_branding_no_delete()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rejects %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_org_receipt_branding_versioning ON org_receipt_branding;
CREATE TRIGGER trg_org_receipt_branding_versioning
  BEFORE INSERT OR UPDATE ON org_receipt_branding
  FOR EACH ROW EXECUTE FUNCTION org_receipt_branding_versioning();

DROP TRIGGER IF EXISTS trg_org_receipt_branding_history ON org_receipt_branding;
CREATE TRIGGER trg_org_receipt_branding_history
  AFTER INSERT OR UPDATE ON org_receipt_branding
  FOR EACH ROW EXECUTE FUNCTION org_receipt_branding_record_history();

DROP TRIGGER IF EXISTS trg_org_receipt_branding_no_delete ON org_receipt_branding;
CREATE TRIGGER trg_org_receipt_branding_no_delete
  BEFORE DELETE ON org_receipt_branding
  FOR EACH ROW EXECUTE FUNCTION org_receipt_branding_no_delete();

DROP TRIGGER IF EXISTS trg_org_receipt_branding_no_truncate ON org_receipt_branding;
CREATE TRIGGER trg_org_receipt_branding_no_truncate
  BEFORE TRUNCATE ON org_receipt_branding
  FOR EACH STATEMENT EXECUTE FUNCTION org_receipt_branding_no_delete();

-- History is append-only (049 function: UPDATE / DELETE / TRUNCATE rejected,
-- except the cascade of an organization removal).
DROP TRIGGER IF EXISTS trg_org_receipt_branding_history_append_only ON org_receipt_branding_history;
CREATE TRIGGER trg_org_receipt_branding_history_append_only
  BEFORE UPDATE OR DELETE ON org_receipt_branding_history
  FOR EACH ROW EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_org_receipt_branding_history_no_truncate ON org_receipt_branding_history;
CREATE TRIGGER trg_org_receipt_branding_history_no_truncate
  BEFORE TRUNCATE ON org_receipt_branding_history
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_presentation_append_only();

-- Runtime role (AUDIT.DBROLE.1 migration template): current branding
-- SELECT / INSERT / UPDATE (no DELETE / TRUNCATE); history SELECT only.
REVOKE ALL ON org_receipt_branding, org_receipt_branding_history FROM PUBLIC;
REVOKE ALL ON org_receipt_branding, org_receipt_branding_history FROM caisty_app;
GRANT SELECT, INSERT, UPDATE ON org_receipt_branding TO caisty_app;
GRANT SELECT ON org_receipt_branding_history TO caisty_app;
REVOKE ALL ON FUNCTION org_receipt_branding_versioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_receipt_branding_record_history() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_receipt_branding_no_delete() FROM PUBLIC;
