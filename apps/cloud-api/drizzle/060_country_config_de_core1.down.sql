-- F-06 rollback for 060 (operator only, explicit approval). Restores the 019
-- Germany row (Fiskaly, certified receipts, 5.00 surcharge). Restart the API.
--   psql -U caisty_migrator -d <db> -1 -v ON_ERROR_STOP=1 -f 060_country_config_de_core1.down.sql
UPDATE country_config
SET fiscal_provider = 'fiskaly',
    receipt_mode = 'certified',
    fiscal_surcharge_cents = 500,
    updated_at = now()
WHERE code = 'DE';
