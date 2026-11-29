-- TAX.1c: persist POS financial calculation version on receipts.
-- Additive nullable column. Existing rows stay NULL (unknown provenance).
-- Does not rewrite gross/net/tax, payments, lines, events, statuses, or identities.
-- Do not apply to production without a separate authorization.

ALTER TABLE pos_receipts
  ADD COLUMN IF NOT EXISTS financial_calculation_version INTEGER;

DO $$
BEGIN
  ALTER TABLE pos_receipts
    ADD CONSTRAINT pos_receipts_financial_calculation_version_chk
    CHECK (
      financial_calculation_version IS NULL
      OR financial_calculation_version IN (1, 2)
    );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
