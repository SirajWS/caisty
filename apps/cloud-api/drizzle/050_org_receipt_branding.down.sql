-- RECEIPT.BRANDING.CLOUD.1 rollback for 050 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 050_org_receipt_branding.down.sql
-- Removes the organization branding and its history. Receipt images
-- (org_receipt_assets, 049) and every receipt's frozen presentation stay;
-- devices fall back to their local branding. Financial tables are untouched.
-- Run only with explicit approval: saved branding versions cannot be recreated.

DROP TABLE IF EXISTS org_receipt_branding;
DROP TABLE IF EXISTS org_receipt_branding_history;
DROP FUNCTION IF EXISTS org_receipt_branding_versioning();
DROP FUNCTION IF EXISTS org_receipt_branding_record_history();
DROP FUNCTION IF EXISTS org_receipt_branding_no_delete();
