-- REPORTS.PRODUCT.IDENTITY.1 rollback for 053 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 053_receipt_line_catalog_product.down.sql
-- Drops the catalog product identity of sale lines: product reporting falls back
-- to the device-local sku for every line. Financial values are untouched.
-- The recorded catalog ids are lost; run only with explicit approval.
-- Rollback order: 054 down first (if applied), then this file.

DROP INDEX IF EXISTS idx_pos_receipt_original_lines_org_catalog_product;
ALTER TABLE pos_receipt_original_lines DROP COLUMN IF EXISTS catalog_product_id;
