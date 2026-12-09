-- RECEIPT.IMMUTABILITY.DB.2: completed sales cannot be deleted, by any role.
-- Depends on 054 (RECEIPT.IMMUTABILITY.DB.1). No data is changed: only two
-- functions and four triggers are added.
--
-- Before 055 the runtime role (caisty_app) already had no DELETE / TRUNCATE on
-- pos_receipts and pos_sale_payments and cannot delete a device, customer or
-- organization, so it cannot remove a sale directly or by cascade. The owner,
-- the migrator and the superuser still could, for example with an
-- unconditional `DELETE FROM orgs` / `DELETE FROM devices` (as in the dev seed
-- script src/db/seed.ts), which cascades to every receipt with its original
-- lines, events and presentation snapshots.
--
-- After 055, for EVERY role:
--   - DELETE of a pos_receipts or pos_sale_payments row is rejected, also when
--     it is the ON DELETE CASCADE of a removed organization or device;
--   - TRUNCATE of either table is rejected.
-- Errors: SQLSTATE 42501 (insufficient_privilege), message prefix
-- "receipt immutability:".
--
-- Disposable test databases only: a database whose owner / a superuser has set
--   ALTER DATABASE <db> SET caisty.disposable_test_db = 'on';
-- (database-level setting in pg_db_role_setting; a session-level SET does NOT
-- count) keeps allowing deletion, so isolated test fixtures can clean up.
-- Never set this on staging or production. This is protection against
-- accidental deletion; a superuser can still disable triggers deliberately.
--
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 055_receipt_retention.sql
-- Verify with 055_verify.sql; roll back with 055_receipt_retention.down.sql.

-- True only when the current database itself is declared disposable.
CREATE OR REPLACE FUNCTION receipt_retention_disposable_db()
RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1
    FROM pg_db_role_setting s
    JOIN pg_database d ON d.oid = s.setdatabase
    WHERE d.datname = current_database()
      AND s.setrole = 0
      AND 'caisty.disposable_test_db=on' = ANY (s.setconfig)
  );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION receipt_retention_no_delete()
RETURNS trigger AS $$
BEGIN
  IF receipt_retention_disposable_db() THEN
    IF TG_LEVEL = 'ROW' THEN
      RETURN OLD;
    END IF;
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'receipt immutability: % rows cannot be deleted (% rejected)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege',
          HINT = 'Completed sales are retained; record a refund or correction event instead.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_pos_receipts_no_delete ON pos_receipts;
CREATE TRIGGER trg_pos_receipts_no_delete
  BEFORE DELETE ON pos_receipts
  FOR EACH ROW EXECUTE FUNCTION receipt_retention_no_delete();

DROP TRIGGER IF EXISTS trg_pos_receipts_no_truncate ON pos_receipts;
CREATE TRIGGER trg_pos_receipts_no_truncate
  BEFORE TRUNCATE ON pos_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_retention_no_delete();

DROP TRIGGER IF EXISTS trg_pos_sale_payments_no_delete ON pos_sale_payments;
CREATE TRIGGER trg_pos_sale_payments_no_delete
  BEFORE DELETE ON pos_sale_payments
  FOR EACH ROW EXECUTE FUNCTION receipt_retention_no_delete();

DROP TRIGGER IF EXISTS trg_pos_sale_payments_no_truncate ON pos_sale_payments;
CREATE TRIGGER trg_pos_sale_payments_no_truncate
  BEFORE TRUNCATE ON pos_sale_payments
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_retention_no_delete();

REVOKE ALL ON FUNCTION receipt_retention_no_delete() FROM PUBLIC;
