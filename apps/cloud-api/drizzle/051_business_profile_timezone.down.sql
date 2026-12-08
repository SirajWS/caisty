-- CURRENCY.INTL.1 rollback: drops the organization timezone column.
-- Organizations fall back to the legacy Europe/Berlin reporting calendar.
ALTER TABLE business_profiles DROP CONSTRAINT IF EXISTS business_profiles_timezone_chk;
ALTER TABLE business_profiles DROP COLUMN IF EXISTS timezone;
