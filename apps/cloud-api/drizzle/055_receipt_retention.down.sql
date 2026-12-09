-- RECEIPT.IMMUTABILITY.DB.2 rollback for 055 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 055_receipt_retention.down.sql
-- Drops only the 055 triggers and functions. No data and no grant is changed;
-- the 054 protections (immutable columns, append-only lines and events) stay.

DROP TRIGGER IF EXISTS trg_pos_receipts_no_delete ON pos_receipts;
DROP TRIGGER IF EXISTS trg_pos_receipts_no_truncate ON pos_receipts;
DROP TRIGGER IF EXISTS trg_pos_sale_payments_no_delete ON pos_sale_payments;
DROP TRIGGER IF EXISTS trg_pos_sale_payments_no_truncate ON pos_sale_payments;
DROP FUNCTION IF EXISTS receipt_retention_no_delete();
DROP FUNCTION IF EXISTS receipt_retention_disposable_db();
