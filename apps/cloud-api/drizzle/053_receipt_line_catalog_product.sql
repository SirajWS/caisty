-- REPORTS.PRODUCT.IDENTITY.1: organization-wide product identity on sale lines.
-- Additive only: one nullable column and one index on pos_receipt_original_lines.
--
-- catalog_product_id = the Cloud catalog product (catalog_products.id) the POS
-- sold on this line, as recorded at checkout. The API stores it only when it is
-- a catalog product of the SAME organization (soft-deleted products included);
-- otherwise NULL, and the sale is still accepted. It is written at insert only.
-- sku keeps the device-local product id, unchanged.
--
-- No backfill: every historical line stays NULL and keeps its sku-based
-- reporting identity. No foreign key: a sale line must never block or be
-- rewritten by a catalog change (the org check happens in the API at insert).
-- Grants are unchanged: caisty_app keeps INSERT/SELECT on this table, which
-- covers the new column.
--
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 053_receipt_line_catalog_product.sql
-- Never to production in this package. Verify with 053_verify.sql; roll back
-- with 053_receipt_line_catalog_product.down.sql.

ALTER TABLE pos_receipt_original_lines
  ADD COLUMN IF NOT EXISTS catalog_product_id UUID;

CREATE INDEX IF NOT EXISTS idx_pos_receipt_original_lines_org_catalog_product
  ON pos_receipt_original_lines (org_id, catalog_product_id)
  WHERE catalog_product_id IS NOT NULL;
