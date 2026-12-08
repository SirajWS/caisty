-- CURRENCY.INTL.1: authoritative organization timezone (IANA name) for business
-- dates and reporting boundaries. Additive only: one nullable column, no backfill.
-- NULL = not configured: reporting keeps the legacy Europe/Berlin calendar, so
-- every existing organization keeps exactly its historical reporting semantics
-- until its owner chooses a timezone. Historical financial rows are untouched.
-- Apply to the LOCAL staging database only after explicit approval, as the
-- migrator (objects are owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 051_business_profile_timezone.sql
-- Never to production in this package. Verify with 051_verify.sql; roll back
-- with 051_business_profile_timezone.down.sql.

ALTER TABLE business_profiles
  ADD COLUMN IF NOT EXISTS timezone VARCHAR(64);

-- Shape check only; the API validates against the runtime IANA database.
ALTER TABLE business_profiles
  DROP CONSTRAINT IF EXISTS business_profiles_timezone_chk;
ALTER TABLE business_profiles
  ADD CONSTRAINT business_profiles_timezone_chk
  CHECK (timezone IS NULL OR timezone ~ '^[A-Za-z][A-Za-z0-9_+\-]*(/[A-Za-z0-9_+\-]+)*$');
