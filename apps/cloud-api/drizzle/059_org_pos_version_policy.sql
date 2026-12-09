-- TAX.1 R2 (Wave 1b G1): per-organization opt-in for the minimum supported POS
-- version. WRITTEN ONLY — not applied anywhere. Depends on orgs, admin_users,
-- devices, the 049 function receipt_presentation_append_only() and the
-- AUDIT.DBROLE.1 roles.
--
-- Additive. No backfill: no organization gets a row, so NO existing
-- organization is enforced (no row = not enforced). The global minimum itself
-- is deployment configuration (env CAISTY_POS_MIN_SUPPORTED_VERSION); without
-- it nothing is enforced anywhere, whatever this table says.
--
-- org_pos_version_policy — current setting of an organization:
--   min_version_enforced: registers below the global minimum (or not reporting
--   a version) receive no checkout configuration (GET /pos/financial-gates →
--   426). Completed sales still synchronize; nothing else is restricted.
--   change_source: 'admin' (platform superadmin, admin id required) or
--   'onboarding' (server-side organization creation while a global minimum is
--   set; no admin). An 'onboarding' row may only be INSERTED (revision 1), in
--   the SAME transaction that created the organization, for an organization
--   without devices. Every later change is an 'admin' change.
-- org_pos_version_policy_events — every revision with the previous value,
-- written by the database (trigger, SECURITY DEFINER); append-only.
--
-- Errors: SQLSTATE 23514 (check_violation), message prefix "pos version policy:".
--
-- Apply only after explicit approval, as the migrator (objects owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 059_org_pos_version_policy.sql
-- Verify with 059_verify.sql; roll back with 059_org_pos_version_policy.down.sql.

CREATE TABLE IF NOT EXISTS org_pos_version_policy (
  org_id UUID PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  min_version_enforced BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL,
  change_source VARCHAR(16) NOT NULL DEFAULT 'admin',
  change_reason VARCHAR(500) NOT NULL,
  updated_by_admin_user_id UUID NULL REFERENCES admin_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT org_pos_version_policy_revision_chk CHECK (revision >= 1),
  CONSTRAINT org_pos_version_policy_reason_chk CHECK (char_length(btrim(change_reason)) >= 10),
  CONSTRAINT org_pos_version_policy_source_chk CHECK (
    (change_source = 'admin' AND updated_by_admin_user_id IS NOT NULL)
    OR (change_source = 'onboarding' AND updated_by_admin_user_id IS NULL AND revision = 1)
  )
);

CREATE TABLE IF NOT EXISTS org_pos_version_policy_events (
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  min_version_enforced BOOLEAN NOT NULL,
  previous_min_version_enforced BOOLEAN NOT NULL,
  change_source VARCHAR(16) NOT NULL,
  change_reason VARCHAR(500) NOT NULL,
  updated_by_admin_user_id UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, revision),
  CONSTRAINT org_pos_version_policy_events_source_chk CHECK (
    (change_source = 'admin' AND updated_by_admin_user_id IS NOT NULL)
    OR (change_source = 'onboarding' AND updated_by_admin_user_id IS NULL)
  )
);

CREATE OR REPLACE FUNCTION org_pos_version_policy_versioning()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'pos version policy: starts at revision 1' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.change_source = 'onboarding' THEN
      IF NOT EXISTS (
        SELECT 1 FROM orgs o
        WHERE o.id = NEW.org_id AND o.xmin::text = (pg_current_xact_id()::xid)::text
      ) THEN
        RAISE EXCEPTION 'pos version policy: onboarding default only for an organization created in the same transaction'
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM devices d WHERE d.org_id = NEW.org_id) THEN
        RAISE EXCEPTION 'pos version policy: onboarding default only for an organization without devices'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW.org_id <> OLD.org_id THEN
      RAISE EXCEPTION 'pos version policy: organization cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'pos version policy: revision must increase by one' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.change_source <> 'admin' THEN
      RAISE EXCEPTION 'pos version policy: changes after onboarding are superadmin changes'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION org_pos_version_policy_record_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO org_pos_version_policy_events (
    org_id, revision, min_version_enforced, previous_min_version_enforced,
    change_source, change_reason, updated_by_admin_user_id, updated_at
  ) VALUES (
    NEW.org_id, NEW.revision, NEW.min_version_enforced,
    CASE WHEN TG_OP = 'INSERT' THEN FALSE ELSE OLD.min_version_enforced END,
    NEW.change_source, NEW.change_reason, NEW.updated_by_admin_user_id, NEW.updated_at
  );
  RETURN NULL;
END;
$$;

-- No DELETE / TRUNCATE (only the cascade of an organization removal).
CREATE OR REPLACE FUNCTION org_pos_version_policy_no_delete()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rejects %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_org_pos_version_policy_versioning ON org_pos_version_policy;
CREATE TRIGGER trg_org_pos_version_policy_versioning
  BEFORE INSERT OR UPDATE ON org_pos_version_policy
  FOR EACH ROW EXECUTE FUNCTION org_pos_version_policy_versioning();

DROP TRIGGER IF EXISTS trg_org_pos_version_policy_event ON org_pos_version_policy;
CREATE TRIGGER trg_org_pos_version_policy_event
  AFTER INSERT OR UPDATE ON org_pos_version_policy
  FOR EACH ROW EXECUTE FUNCTION org_pos_version_policy_record_event();

DROP TRIGGER IF EXISTS trg_org_pos_version_policy_no_delete ON org_pos_version_policy;
CREATE TRIGGER trg_org_pos_version_policy_no_delete
  BEFORE DELETE ON org_pos_version_policy
  FOR EACH ROW EXECUTE FUNCTION org_pos_version_policy_no_delete();

DROP TRIGGER IF EXISTS trg_org_pos_version_policy_no_truncate ON org_pos_version_policy;
CREATE TRIGGER trg_org_pos_version_policy_no_truncate
  BEFORE TRUNCATE ON org_pos_version_policy
  FOR EACH STATEMENT EXECUTE FUNCTION org_pos_version_policy_no_delete();

DROP TRIGGER IF EXISTS trg_org_pos_version_policy_events_append_only ON org_pos_version_policy_events;
CREATE TRIGGER trg_org_pos_version_policy_events_append_only
  BEFORE UPDATE OR DELETE ON org_pos_version_policy_events
  FOR EACH ROW EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_org_pos_version_policy_events_no_truncate ON org_pos_version_policy_events;
CREATE TRIGGER trg_org_pos_version_policy_events_no_truncate
  BEFORE TRUNCATE ON org_pos_version_policy_events
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_presentation_append_only();

-- Runtime role: current setting SELECT / INSERT / UPDATE; events SELECT only.
REVOKE ALL ON org_pos_version_policy, org_pos_version_policy_events FROM PUBLIC;
REVOKE ALL ON org_pos_version_policy, org_pos_version_policy_events FROM caisty_app;
GRANT SELECT, INSERT, UPDATE ON org_pos_version_policy TO caisty_app;
GRANT SELECT ON org_pos_version_policy_events TO caisty_app;
REVOKE ALL ON FUNCTION org_pos_version_policy_versioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_pos_version_policy_record_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_pos_version_policy_no_delete() FROM PUBLIC;
