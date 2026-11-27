-- PRODUCT.4: POS source identity for idempotent catalog import, plus image metadata.
-- Additive only. No changes to financial POS tables.
-- Apply only to isolated local Docker PostgreSQL. Do not apply to shared staging or production.

CREATE TABLE IF NOT EXISTS catalog_product_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  device_id UUID NOT NULL,
  local_product_id TEXT NOT NULL,
  product_id UUID NOT NULL REFERENCES catalog_products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_product_sources_org_device_local
  ON catalog_product_sources (org_id, device_id, local_product_id);

CREATE INDEX IF NOT EXISTS idx_catalog_product_sources_product
  ON catalog_product_sources (product_id);

CREATE TABLE IF NOT EXISTS catalog_product_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  product_id UUID REFERENCES catalog_products(id) ON DELETE SET NULL,
  content_type VARCHAR(64) NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  storage_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_catalog_product_images_org
  ON catalog_product_images (org_id, created_at);
