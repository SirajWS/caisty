-- PRODUCT.8: logical product deletion.
-- Additive only. Existing products remain visible (deleted_at IS NULL).
-- Do not apply to production without a separate authorization.
-- Does not delete catalog media, source mappings, or financial records.

ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_catalog_products_org_deleted
  ON catalog_products (org_id, deleted_at);
