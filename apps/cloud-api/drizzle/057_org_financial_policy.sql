-- TAX.1 VAT policy (Wave 1 F): new organizations start with VAT version 2;
-- existing organizations move one by one under superadmin control.
-- Depends on 052 (org_financial_gates, org_financial_gate_events), 025
-- (pos_receipts), devices, orgs and the AUDIT.DBROLE.1 roles.
--
-- Additive. No backfill: no existing row changes value (new columns default to
-- legacy_checkout_blocked = false, change_source = 'admin'), no organization
-- gets a row, no receipt, payment or refund is touched.
--
-- 1. org_financial_gates.legacy_checkout_blocked (default FALSE): superadmin,
--    audited, per organization. When TRUE and the organization still has
--    checkout_inclusive_vat_ready = FALSE, POS registers block NEW sales instead
--    of recording them with the legacy (version 1) VAT. Completed sales still
--    synchronize (the Cloud never rejects a completed sale because of a gate).
-- 2. change_source: 'admin' (platform superadmin, admin id required) or
--    'onboarding' (server-side organization creation; no admin). An
--    'onboarding' row may only be INSERTED (revision 1), in the SAME
--    transaction that created the organization, for an organization without
--    devices and without receipts. Every later change is an 'admin' change.
-- 3. Version 1 is never restored: an update that leaves an organization with
--    version 2 off AND legacy checkout allowed is rejected if the organization
--    has ever had version 2 on (current row or any audit event). Disabling
--    version 2 therefore requires legacy_checkout_blocked = TRUE (checkout
--    blocked, not reverted).
-- 4. The audit trigger records legacy_checkout_blocked (new + previous) and
--    change_source. Events stay append-only (052 / 049 triggers unchanged).
--
-- Errors: SQLSTATE 23514 (check_violation), message prefix "financial policy:".
--
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 057_org_financial_policy.sql
-- Never to production in this package. Verify with 057_verify.sql; roll back
-- with 057_org_financial_policy.down.sql.

ALTER TABLE org_financial_gates
  ADD COLUMN IF NOT EXISTS legacy_checkout_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS change_source VARCHAR(16) NOT NULL DEFAULT 'admin';
ALTER TABLE org_financial_gates ALTER COLUMN updated_by_admin_user_id DROP NOT NULL;
ALTER TABLE org_financial_gates DROP CONSTRAINT IF EXISTS org_financial_gates_source_chk;
ALTER TABLE org_financial_gates ADD CONSTRAINT org_financial_gates_source_chk CHECK (
  (change_source = 'admin' AND updated_by_admin_user_id IS NOT NULL)
  OR (change_source = 'onboarding' AND updated_by_admin_user_id IS NULL AND revision = 1)
);

ALTER TABLE org_financial_gate_events
  ADD COLUMN IF NOT EXISTS legacy_checkout_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS previous_legacy_checkout_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS change_source VARCHAR(16) NOT NULL DEFAULT 'admin';
ALTER TABLE org_financial_gate_events ALTER COLUMN updated_by_admin_user_id DROP NOT NULL;
ALTER TABLE org_financial_gate_events DROP CONSTRAINT IF EXISTS org_financial_gate_events_source_chk;
ALTER TABLE org_financial_gate_events ADD CONSTRAINT org_financial_gate_events_source_chk CHECK (
  (change_source = 'admin' AND updated_by_admin_user_id IS NOT NULL)
  OR (change_source = 'onboarding' AND updated_by_admin_user_id IS NULL)
);

-- Revision rules (052) + onboarding and version 1 rules (057).
CREATE OR REPLACE FUNCTION org_financial_gates_versioning()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'financial gates start at revision 1' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.change_source = 'onboarding' THEN
      -- Only the transaction that created the organization may write its
      -- onboarding default (never an existing organization).
      IF NOT EXISTS (
        SELECT 1 FROM orgs o
        WHERE o.id = NEW.org_id AND o.xmin::text = (pg_current_xact_id()::xid)::text
      ) THEN
        RAISE EXCEPTION 'financial policy: onboarding defaults only for an organization created in the same transaction'
          USING ERRCODE = 'check_violation';
      END IF;
      IF EXISTS (SELECT 1 FROM devices d WHERE d.org_id = NEW.org_id)
         OR EXISTS (SELECT 1 FROM pos_receipts r WHERE r.org_id = NEW.org_id) THEN
        RAISE EXCEPTION 'financial policy: onboarding defaults only for an organization without devices or receipts'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSE
    IF NEW.org_id <> OLD.org_id THEN
      RAISE EXCEPTION 'financial gates organization cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'financial gates revision must increase by one' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.change_source <> 'admin' THEN
      RAISE EXCEPTION 'financial policy: changes after onboarding are superadmin changes'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.checkout_inclusive_vat_ready = FALSE AND NEW.legacy_checkout_blocked = FALSE AND (
         OLD.checkout_inclusive_vat_ready
         OR EXISTS (
           SELECT 1 FROM org_financial_gate_events e
           WHERE e.org_id = NEW.org_id AND e.checkout_inclusive_vat_ready
         )
       ) THEN
      RAISE EXCEPTION 'financial policy: version 1 checkout cannot be restored; disabling version 2 requires legacy_checkout_blocked'
        USING ERRCODE = 'check_violation';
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
    legacy_checkout_blocked, previous_legacy_checkout_blocked, change_source,
    change_reason, updated_by_admin_user_id, updated_at
  ) VALUES (
    NEW.org_id, NEW.revision, NEW.checkout_inclusive_vat_ready, NEW.cloud_pos_refund_ready,
    CASE WHEN TG_OP = 'INSERT' THEN FALSE ELSE OLD.checkout_inclusive_vat_ready END,
    CASE WHEN TG_OP = 'INSERT' THEN FALSE ELSE OLD.cloud_pos_refund_ready END,
    NEW.legacy_checkout_blocked,
    CASE WHEN TG_OP = 'INSERT' THEN FALSE ELSE OLD.legacy_checkout_blocked END,
    NEW.change_source,
    NEW.change_reason, NEW.updated_by_admin_user_id, NEW.updated_at
  );
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION org_financial_gates_versioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_financial_gates_record_event() FROM PUBLIC;
-- Grants unchanged (052): caisty_app SELECT / INSERT / UPDATE on the gates,
-- SELECT on the events; no DELETE / TRUNCATE.
