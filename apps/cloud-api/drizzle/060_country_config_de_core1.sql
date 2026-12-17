-- F-06 (FIX.03A): Germany in Core 1.0 (International Edition).
-- Core 1.0 ships no fiscal adapter and blocks no country. Germany therefore
-- gets no fiscal provider, standard receipts, no certified/pending state and
-- no fiscal surcharge. fiscal_required stays TRUE (a TSE is legally required in
-- Germany); the application shows it as "not available yet" and never blocks.
--
-- Data only, one row. Derived per-organization fields (business_profiles
-- fiscal_*/compliance/pos readiness, fiscal_configurations) are recomputed by
-- the application from country_config on the next read — the API caches
-- country_config at startup, so restart the API after applying.
--   psql -U caisty_migrator -d <db> -1 -v ON_ERROR_STOP=1 -f 060_country_config_de_core1.sql
-- Rollback: 060_country_config_de_core1.down.sql

UPDATE country_config
SET fiscal_provider = NULL,
    receipt_mode = 'standard',
    fiscal_surcharge_cents = 0,
    updated_at = now()
WHERE code = 'DE';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM country_config
    WHERE code = 'DE' AND fiscal_provider IS NULL AND receipt_mode = 'standard'
      AND fiscal_surcharge_cents = 0 AND status = 'active'
  ) THEN
    RAISE EXCEPTION '060: Germany row missing or not in the Core 1.0 state';
  END IF;
END $$;
