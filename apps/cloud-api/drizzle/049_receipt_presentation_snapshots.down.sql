-- RECEIPT.PRESENTATION.CLOUD.1 rollback for 049 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 049_receipt_presentation_snapshots.down.sql
-- Removes the presentation snapshots and receipt images. Financial tables are
-- untouched; receipts fall back to "not recorded" for historical presentation.
-- Run only with explicit approval: stored presentations cannot be recreated.

DROP TABLE IF EXISTS pos_receipt_presentation_snapshots;
DROP TABLE IF EXISTS org_receipt_assets;
DROP FUNCTION IF EXISTS pos_receipt_presentation_check_owner();
DROP FUNCTION IF EXISTS org_receipt_assets_check_hash();
DROP FUNCTION IF EXISTS receipt_presentation_append_only();
