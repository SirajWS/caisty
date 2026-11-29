-- TAX.1d.1: immutable original line financial snapshots for completed receipts.
-- Additive table. Existing receipts, order lines, payments, and events are not rewritten.
-- Missing snapshots stay missing (no zero backfill). Zero remains a valid stored amount.
-- Do not apply to production without a separate authorization.

CREATE TABLE IF NOT EXISTS pos_receipt_original_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  receipt_id UUID NOT NULL REFERENCES pos_receipts(id) ON DELETE CASCADE,
  line_index INTEGER NOT NULL,
  original_line_id TEXT,
  sku TEXT,
  product_name TEXT,
  quantity NUMERIC(12, 3) NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  pre_discount_gross_cents INTEGER NOT NULL,
  item_discount_cents INTEGER NOT NULL,
  cart_discount_cents INTEGER NOT NULL,
  final_gross_cents INTEGER NOT NULL,
  tax_cents INTEGER NOT NULL,
  net_cents INTEGER NOT NULL,
  tax_rate_bps INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_receipt_original_lines_receipt_index
  ON pos_receipt_original_lines (receipt_id, line_index);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pos_receipt_original_lines_receipt_local_id
  ON pos_receipt_original_lines (receipt_id, original_line_id)
  WHERE original_line_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pos_receipt_original_lines_org_receipt
  ON pos_receipt_original_lines (org_id, receipt_id);

DO $$
BEGIN
  ALTER TABLE pos_receipt_original_lines
    ADD CONSTRAINT pos_receipt_original_lines_money_nonneg_chk
    CHECK (
      unit_price_cents >= 0
      AND pre_discount_gross_cents >= 0
      AND item_discount_cents >= 0
      AND cart_discount_cents >= 0
      AND final_gross_cents >= 0
      AND tax_cents >= 0
      AND net_cents >= 0
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE pos_receipt_original_lines
    ADD CONSTRAINT pos_receipt_original_lines_discount_identity_chk
    CHECK (
      pre_discount_gross_cents - item_discount_cents - cart_discount_cents
      = final_gross_cents
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE pos_receipt_original_lines
    ADD CONSTRAINT pos_receipt_original_lines_gross_identity_chk
    CHECK (net_cents + tax_cents = final_gross_cents);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE pos_receipt_original_lines
    ADD CONSTRAINT pos_receipt_original_lines_tax_rate_chk
    CHECK (tax_rate_bps >= 0 AND tax_rate_bps <= 100000);
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
