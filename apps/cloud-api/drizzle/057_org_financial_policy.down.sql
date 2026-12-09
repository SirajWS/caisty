-- TAX.1 VAT policy rollback for 057 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 057_org_financial_policy.down.sql
-- Restores the 052 functions and removes the 057 columns and constraints.
-- Refuses (and changes nothing) when an organization has an onboarding row or
-- a legacy checkout block, or when an onboarding / blocked audit event exists:
-- such rows cannot be represented in the 052 schema and the audit trail is
-- never rewritten. Receipts and refunds are untouched.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM org_financial_gates WHERE change_source <> 'admin' OR legacy_checkout_blocked)
     OR EXISTS (SELECT 1 FROM org_financial_gate_events
                WHERE change_source <> 'admin' OR legacy_checkout_blocked OR previous_legacy_checkout_blocked) THEN
    RAISE EXCEPTION '057 rollback refused: onboarding or legacy-checkout-block rows exist';
  END IF;
END $$;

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

ALTER TABLE org_financial_gates DROP CONSTRAINT IF EXISTS org_financial_gates_source_chk;
ALTER TABLE org_financial_gates ALTER COLUMN updated_by_admin_user_id SET NOT NULL;
ALTER TABLE org_financial_gates DROP COLUMN IF EXISTS legacy_checkout_blocked;
ALTER TABLE org_financial_gates DROP COLUMN IF EXISTS change_source;

ALTER TABLE org_financial_gate_events DROP CONSTRAINT IF EXISTS org_financial_gate_events_source_chk;
ALTER TABLE org_financial_gate_events ALTER COLUMN updated_by_admin_user_id SET NOT NULL;
ALTER TABLE org_financial_gate_events DROP COLUMN IF EXISTS legacy_checkout_blocked;
ALTER TABLE org_financial_gate_events DROP COLUMN IF EXISTS previous_legacy_checkout_blocked;
ALTER TABLE org_financial_gate_events DROP COLUMN IF EXISTS change_source;

REVOKE ALL ON FUNCTION org_financial_gates_versioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_financial_gates_record_event() FROM PUBLIC;
