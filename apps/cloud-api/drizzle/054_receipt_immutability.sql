-- RECEIPT.IMMUTABILITY.DB.1: completed sales are immutable in the database.
-- Depends on 042 (original lines), 053 (catalog_product_id) and the
-- AUDIT.DBROLE.1 roles. No data is changed: only grants and triggers.
--
-- 1. Runtime role (caisty_app): UPDATE only on the columns the API writes
--    (table-level UPDATE is replaced by column-level grants):
--      pos_receipts       status, updated_at                (refund status, presentation timestamp)
--                         local_order_id, receipt_number,
--                         fiscal_status, sync_batch_id      (sync duplicate replay)
--      pos_sale_payments  method, updated_at                (payment method correction, sync replay)
--                         local_order_id, local_receipt_id,
--                         sync_batch_id                     (sync duplicate replay)
--    INSERT / SELECT are unchanged; there is still no DELETE / TRUNCATE.
-- 2. BEFORE UPDATE triggers on pos_receipts and pos_sale_payments, for EVERY
--    role (owner, migrator and superuser included): identity and financial
--    columns can never change (amounts, currency, sold_at / paid_at,
--    financial_calculation_version, org_id, device_id, local receipt / payment
--    id, id, created_at); an assigned receipt_number can never change.
--    Updates that rewrite a column with its current value still pass, so the
--    sync replay and the refund status transitions keep working.
-- 3. pos_receipt_original_lines and pos_receipt_events are append-only for
--    EVERY role: UPDATE, DELETE and TRUNCATE are rejected. Exceptions, only as
--    a cascade of a parent row change (trigger depth > 1):
--      - DELETE cascaded from the removal of the receipt, device or organization;
--      - pos_receipt_events: ON DELETE SET NULL of customer_id / sync_batch_id
--        (customer or sync batch removed), with every other column unchanged.
--
-- Errors: SQLSTATE 42501 (insufficient_privilege), message prefix
-- "receipt immutability:", naming the table and the rejected column / operation.
-- The existing audit protections (049 presentation snapshots and assets, 050
-- receipt branding history, 048 employee_auth_events, 052 gate events) are not
-- touched.
--
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 054_receipt_immutability.sql
-- Never to production in this package. Verify with 054_verify.sql; roll back
-- with 054_receipt_immutability.down.sql.

-- Receipts and payments: identity and financial columns never change.
CREATE OR REPLACE FUNCTION receipt_immutability_guard_update()
RETURNS trigger AS $$
DECLARE
  changed TEXT;
BEGIN
  IF TG_TABLE_NAME = 'pos_receipts' THEN
    changed := CASE
      WHEN NEW.id IS DISTINCT FROM OLD.id THEN 'id'
      WHEN NEW.org_id IS DISTINCT FROM OLD.org_id THEN 'org_id'
      WHEN NEW.device_id IS DISTINCT FROM OLD.device_id THEN 'device_id'
      WHEN NEW.local_receipt_id IS DISTINCT FROM OLD.local_receipt_id THEN 'local_receipt_id'
      WHEN NEW.net_cents IS DISTINCT FROM OLD.net_cents THEN 'net_cents'
      WHEN NEW.tax_cents IS DISTINCT FROM OLD.tax_cents THEN 'tax_cents'
      WHEN NEW.gross_cents IS DISTINCT FROM OLD.gross_cents THEN 'gross_cents'
      WHEN NEW.currency IS DISTINCT FROM OLD.currency THEN 'currency'
      WHEN NEW.sold_at IS DISTINCT FROM OLD.sold_at THEN 'sold_at'
      WHEN NEW.financial_calculation_version IS DISTINCT FROM OLD.financial_calculation_version
        THEN 'financial_calculation_version'
      WHEN NEW.created_at IS DISTINCT FROM OLD.created_at THEN 'created_at'
      WHEN OLD.receipt_number IS NOT NULL
        AND NEW.receipt_number IS DISTINCT FROM OLD.receipt_number THEN 'receipt_number'
    END;
  ELSIF TG_TABLE_NAME = 'pos_sale_payments' THEN
    changed := CASE
      WHEN NEW.id IS DISTINCT FROM OLD.id THEN 'id'
      WHEN NEW.org_id IS DISTINCT FROM OLD.org_id THEN 'org_id'
      WHEN NEW.device_id IS DISTINCT FROM OLD.device_id THEN 'device_id'
      WHEN NEW.local_payment_id IS DISTINCT FROM OLD.local_payment_id THEN 'local_payment_id'
      WHEN NEW.amount_cents IS DISTINCT FROM OLD.amount_cents THEN 'amount_cents'
      WHEN NEW.currency IS DISTINCT FROM OLD.currency THEN 'currency'
      WHEN NEW.paid_at IS DISTINCT FROM OLD.paid_at THEN 'paid_at'
      WHEN NEW.created_at IS DISTINCT FROM OLD.created_at THEN 'created_at'
    END;
  ELSE
    RAISE EXCEPTION 'receipt immutability: guard not configured for %', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF changed IS NOT NULL THEN
    RAISE EXCEPTION 'receipt immutability: %.% cannot be changed', TG_TABLE_NAME, changed
      USING ERRCODE = 'insufficient_privilege',
            HINT = 'Completed sales are immutable; record a refund or correction event instead.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Original lines and receipt events: append-only.
CREATE OR REPLACE FUNCTION receipt_immutability_append_only()
RETURNS trigger AS $$
DECLARE
  n JSONB;
  o JSONB;
BEGIN
  IF TG_LEVEL = 'ROW' AND pg_trigger_depth() > 1 THEN
    -- Cascade of a removed receipt, device or organization.
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    -- ON DELETE SET NULL of a removed customer / sync batch: only those
    -- references may become NULL, every other column stays identical.
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'pos_receipt_events' THEN
      n := to_jsonb(NEW);
      o := to_jsonb(OLD);
      IF (n - 'customer_id' - 'sync_batch_id') = (o - 'customer_id' - 'sync_batch_id')
         AND (n -> 'customer_id' = 'null'::jsonb OR n -> 'customer_id' = o -> 'customer_id')
         AND (n -> 'sync_batch_id' = 'null'::jsonb OR n -> 'sync_batch_id' = o -> 'sync_batch_id') THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'receipt immutability: % is append-only (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Completed sales are immutable; record a refund or correction event instead.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pos_receipts_immutable ON pos_receipts;
CREATE TRIGGER trg_pos_receipts_immutable
  BEFORE UPDATE ON pos_receipts
  FOR EACH ROW EXECUTE FUNCTION receipt_immutability_guard_update();

DROP TRIGGER IF EXISTS trg_pos_sale_payments_immutable ON pos_sale_payments;
CREATE TRIGGER trg_pos_sale_payments_immutable
  BEFORE UPDATE ON pos_sale_payments
  FOR EACH ROW EXECUTE FUNCTION receipt_immutability_guard_update();

DROP TRIGGER IF EXISTS trg_pos_receipt_original_lines_append_only ON pos_receipt_original_lines;
CREATE TRIGGER trg_pos_receipt_original_lines_append_only
  BEFORE UPDATE OR DELETE ON pos_receipt_original_lines
  FOR EACH ROW EXECUTE FUNCTION receipt_immutability_append_only();

DROP TRIGGER IF EXISTS trg_pos_receipt_original_lines_no_truncate ON pos_receipt_original_lines;
CREATE TRIGGER trg_pos_receipt_original_lines_no_truncate
  BEFORE TRUNCATE ON pos_receipt_original_lines
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_immutability_append_only();

DROP TRIGGER IF EXISTS trg_pos_receipt_events_append_only ON pos_receipt_events;
CREATE TRIGGER trg_pos_receipt_events_append_only
  BEFORE UPDATE OR DELETE ON pos_receipt_events
  FOR EACH ROW EXECUTE FUNCTION receipt_immutability_append_only();

DROP TRIGGER IF EXISTS trg_pos_receipt_events_no_truncate ON pos_receipt_events;
CREATE TRIGGER trg_pos_receipt_events_no_truncate
  BEFORE TRUNCATE ON pos_receipt_events
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_immutability_append_only();

-- Runtime role: column-level UPDATE only (revoking the table privilege also
-- removes any column privilege, so the grants below are the complete set).
REVOKE UPDATE ON pos_receipts, pos_sale_payments FROM caisty_app;
GRANT UPDATE (status, updated_at, local_order_id, receipt_number, fiscal_status, sync_batch_id)
  ON pos_receipts TO caisty_app;
GRANT UPDATE (method, updated_at, local_order_id, local_receipt_id, sync_batch_id)
  ON pos_sale_payments TO caisty_app;
REVOKE ALL ON FUNCTION receipt_immutability_guard_update() FROM PUBLIC;
REVOKE ALL ON FUNCTION receipt_immutability_append_only() FROM PUBLIC;
