-- RECEIPT.IMMUTABILITY.DB.1 rollback for 054 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 054_receipt_immutability.down.sql
-- Restores the grants that existed before 054 (caisty_app: table-level UPDATE
-- on pos_receipts and pos_sale_payments; INSERT / SELECT unchanged) and drops
-- only the 054 triggers and functions. No data is changed. Other audit
-- protections (049, 050, 048, 052) are not touched.

DROP TRIGGER IF EXISTS trg_pos_receipts_immutable ON pos_receipts;
DROP TRIGGER IF EXISTS trg_pos_sale_payments_immutable ON pos_sale_payments;
DROP TRIGGER IF EXISTS trg_pos_receipt_original_lines_append_only ON pos_receipt_original_lines;
DROP TRIGGER IF EXISTS trg_pos_receipt_original_lines_no_truncate ON pos_receipt_original_lines;
DROP TRIGGER IF EXISTS trg_pos_receipt_events_append_only ON pos_receipt_events;
DROP TRIGGER IF EXISTS trg_pos_receipt_events_no_truncate ON pos_receipt_events;
DROP FUNCTION IF EXISTS receipt_immutability_guard_update();
DROP FUNCTION IF EXISTS receipt_immutability_append_only();

REVOKE UPDATE ON pos_receipts, pos_sale_payments FROM caisty_app;
GRANT UPDATE ON pos_receipts, pos_sale_payments TO caisty_app;
