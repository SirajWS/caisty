-- PRODUCT.1: org-scoped product catalog for Business Portal (Cloud foundation).
-- Additive only. No changes to pos_orders, pos_receipts, pos_sale_payments, or order lines.
-- Product price edits must not rewrite historical sales (no FK from financial tables).
-- Do not apply to production without a separate authorization.

CREATE TABLE IF NOT EXISTS catalog_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_categories_org_lower_name
  ON catalog_categories (org_id, lower(name));

CREATE INDEX IF NOT EXISTS idx_catalog_categories_org_updated
  ON catalog_categories (org_id, updated_at, id);

CREATE TABLE IF NOT EXISTS catalog_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES catalog_categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER NOT NULL,
  currency VARCHAR(3) NOT NULL,
  image_url TEXT,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  tax_rate_bps INTEGER,
  base_unit TEXT,
  sale_unit_label TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_catalog_products_org_updated
  ON catalog_products (org_id, updated_at, id);

CREATE INDEX IF NOT EXISTS idx_catalog_products_org_status
  ON catalog_products (org_id, status);

CREATE INDEX IF NOT EXISTS idx_catalog_products_org_category
  ON catalog_products (org_id, category_id);
