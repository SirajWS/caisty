-- PRODUCT.7: device-specific catalog availability.
-- Additive only. Existing products default to all authorized devices.
-- Empty selected-device lists are stored as-is and mean unavailable on every device.
-- Do not apply to production without a separate authorization.

ALTER TABLE catalog_products
  ADD COLUMN IF NOT EXISTS availability_mode VARCHAR(32) NOT NULL DEFAULT 'all_devices';

CREATE TABLE IF NOT EXISTS catalog_product_devices (
  product_id UUID NOT NULL REFERENCES catalog_products(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (product_id, device_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_catalog_product_devices_org_product_device
  ON catalog_product_devices (org_id, product_id, device_id);

CREATE INDEX IF NOT EXISTS idx_catalog_product_devices_org_device
  ON catalog_product_devices (org_id, device_id);
