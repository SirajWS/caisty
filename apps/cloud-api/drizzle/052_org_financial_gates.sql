-- FINANCIAL.GATES.1: organization-scoped financial readiness gates.
-- Additive only. Depends on orgs, admin_users, the 049 function
-- receipt_presentation_append_only() and the AUDIT.DBROLE.1 roles.
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 052_org_financial_gates.sql
-- Never to production in this package. Verify with 052_verify.sql; roll back
-- with 052_org_financial_gates.down.sql.
--
-- org_financial_gates — the CURRENT gates of an organization:
--   checkout_inclusive_vat_ready  (POS_CHECKOUT_INCLUSIVE_VAT_READY): new POS
--     sales use the version 2 inclusive VAT calculation;
--   cloud_pos_refund_ready        (CLOUD_POS_REFUND_READY): POS devices may
--     execute completed-sale refunds through Cloud.
-- No row = both gates disabled (the default). No backfill: no organization
-- gets a row from this migration. Revision 1 on insert, exactly +1 on every
-- update (optimistic concurrency in the API). Every change needs a reason and
-- the platform administrator who made it.
--
-- org_financial_gate_events — every revision ever saved, with the previous
-- values, written by the database itself (trigger, SECURITY DEFINER);
-- append-only. Historical receipts and refunds are never touched: a gate only
-- affects operations started after the device has received it.

CREATE TABLE IF NOT EXISTS org_financial_gates (
  org_id UUID PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  checkout_inclusive_vat_ready BOOLEAN NOT NULL DEFAULT FALSE,
  cloud_pos_refund_ready BOOLEAN NOT NULL DEFAULT FALSE,
  revision INTEGER NOT NULL,
  change_reason VARCHAR(500) NOT NULL,
  updated_by_admin_user_id UUID NOT NULL REFERENCES admin_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT org_financial_gates_revision_chk CHECK (revision >= 1),
  CONSTRAINT org_financial_gates_reason_chk CHECK (char_length(btrim(change_reason)) >= 10)
);

CREATE TABLE IF NOT EXISTS org_financial_gate_events (
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  checkout_inclusive_vat_ready BOOLEAN NOT NULL,
  cloud_pos_refund_ready BOOLEAN NOT NULL,
  previous_checkout_inclusive_vat_ready BOOLEAN NOT NULL,
  previous_cloud_pos_refund_ready BOOLEAN NOT NULL,
  change_reason VARCHAR(500) NOT NULL,
  updated_by_admin_user_id UUID NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, revision)
);

-- Revision rules: 1 on insert, exactly +1 on update; the organization never changes.
CREATE OR REPLACE FUNCTION org_financial_gates_versioning()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'financial gates start at revision 1' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF NEW.org_id <> OLD.org_id THEN
      RAISE EXCEPTION 'financial gates organization cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'financial gates revision must increase by one' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Audit row for every saved revision. SECURITY DEFINER: the runtime role has
-- no INSERT on the events table, so only this trigger can write it.
CREATE OR REPLACE FUNCTION org_financial_gates_record_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO org_financial_gate_events (
    org_id, revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
    previous_checkout_inclusive_vat_ready, previous_cloud_pos_refund_ready,
    change_reason, updated_by_admin_user_id, updated_at
  ) VALUES (
    NEW.org_id, NEW.revision, NEW.checkout_inclusive_vat_ready, NEW.cloud_pos_refund_ready,
    CASE WHEN TG_OP = 'INSERT' THEN FALSE ELSE OLD.checkout_inclusive_vat_ready END,
    CASE WHEN TG_OP = 'INSERT' THEN FALSE ELSE OLD.cloud_pos_refund_ready END,
    NEW.change_reason, NEW.updated_by_admin_user_id, NEW.updated_at
  );
  RETURN NULL;
END;
$$;

-- No DELETE / TRUNCATE (only the cascade of an entire organization removal):
-- disabling is an UPDATE, so it is audited like an activation.
CREATE OR REPLACE FUNCTION org_financial_gates_no_delete()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rejects %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_org_financial_gates_versioning ON org_financial_gates;
CREATE TRIGGER trg_org_financial_gates_versioning
  BEFORE INSERT OR UPDATE ON org_financial_gates
  FOR EACH ROW EXECUTE FUNCTION org_financial_gates_versioning();

DROP TRIGGER IF EXISTS trg_org_financial_gates_event ON org_financial_gates;
CREATE TRIGGER trg_org_financial_gates_event
  AFTER INSERT OR UPDATE ON org_financial_gates
  FOR EACH ROW EXECUTE FUNCTION org_financial_gates_record_event();

DROP TRIGGER IF EXISTS trg_org_financial_gates_no_delete ON org_financial_gates;
CREATE TRIGGER trg_org_financial_gates_no_delete
  BEFORE DELETE ON org_financial_gates
  FOR EACH ROW EXECUTE FUNCTION org_financial_gates_no_delete();

DROP TRIGGER IF EXISTS trg_org_financial_gates_no_truncate ON org_financial_gates;
CREATE TRIGGER trg_org_financial_gates_no_truncate
  BEFORE TRUNCATE ON org_financial_gates
  FOR EACH STATEMENT EXECUTE FUNCTION org_financial_gates_no_delete();

-- Events are append-only (049 function: UPDATE / DELETE / TRUNCATE rejected,
-- except the cascade of an organization removal).
DROP TRIGGER IF EXISTS trg_org_financial_gate_events_append_only ON org_financial_gate_events;
CREATE TRIGGER trg_org_financial_gate_events_append_only
  BEFORE UPDATE OR DELETE ON org_financial_gate_events
  FOR EACH ROW EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_org_financial_gate_events_no_truncate ON org_financial_gate_events;
CREATE TRIGGER trg_org_financial_gate_events_no_truncate
  BEFORE TRUNCATE ON org_financial_gate_events
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_presentation_append_only();

-- Runtime role: current gates SELECT / INSERT / UPDATE (no DELETE / TRUNCATE);
-- events SELECT only.
REVOKE ALL ON org_financial_gates, org_financial_gate_events FROM PUBLIC;
REVOKE ALL ON org_financial_gates, org_financial_gate_events FROM caisty_app;
GRANT SELECT, INSERT, UPDATE ON org_financial_gates TO caisty_app;
GRANT SELECT ON org_financial_gate_events TO caisty_app;
REVOKE ALL ON FUNCTION org_financial_gates_versioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_financial_gates_record_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_financial_gates_no_delete() FROM PUBLIC;
