-- F-06: read-only verification of migration 060.
--   psql -d <db> -v ON_ERROR_STOP=1 -f 060_verify.sql
\pset pager off
-- 1. Germany row: no provider, standard receipts, no surcharge, active.
SELECT code, fiscal_required, fiscal_provider, receipt_mode, fiscal_surcharge_cents, status
FROM country_config WHERE code = 'DE';
-- 2. No country is left in a certified mode or with a provider (Core 1.0).
SELECT count(*) AS certified_or_provider_rows
FROM country_config WHERE receipt_mode = 'certified' OR fiscal_provider IS NOT NULL;
