-- CURRENCY.INTL.1 verification (read-only).
SELECT column_name, data_type, character_maximum_length, is_nullable
FROM information_schema.columns
WHERE table_name = 'business_profiles' AND column_name = 'timezone';
SELECT count(*) AS profiles, count(timezone) AS with_timezone FROM business_profiles;
