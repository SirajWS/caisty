-- RECEIPT.IMMUTABILITY.DB.2: read-only verification of migration 055.
-- Run as the bootstrap superuser (needs SET ROLE caisty_app / caisty_owner).
-- Every probe runs in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 055_verify.sql
\pset pager off

-- 1. Triggers and functions (expected: 4 enabled triggers; 2 functions owned by
--    caisty_owner, not security definer).
SELECT tgrelid::regclass AS tbl, tgname, tgenabled
FROM pg_trigger
WHERE tgname IN ('trg_pos_receipts_no_delete', 'trg_pos_receipts_no_truncate',
                 'trg_pos_sale_payments_no_delete', 'trg_pos_sale_payments_no_truncate')
ORDER BY 1, 2;
SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'receipt_retention%' ORDER BY 1;

-- 2. This database must NOT be declared disposable (expected: f on staging and
--    production; t only on an isolated test database).
SELECT receipt_retention_disposable_db() AS disposable_test_db;

-- 3. Runtime role privileges are unchanged by 055 (expected: DELETE, TRUNCATE false).
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['pos_receipts', 'pos_sale_payments', 'devices', 'orgs', 'customers']) t,
     unnest(ARRAY['DELETE', 'TRUNCATE']) p
ORDER BY 1, 2;

-- 4. Live probes (rolled back). Expected: every probe fails, as caisty_app with
--    "permission denied", as owner / superuser with "receipt immutability: ..."
--    (SQLSTATE 42501). Probes that match no row are not meaningful, so each one
--    targets an existing row.
\set ON_ERROR_STOP 0
\echo '--- forbidden as caisty_app (no DELETE grant)'
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM pos_receipts WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM pos_sale_payments WHERE id = (SELECT id FROM pos_sale_payments ORDER BY id LIMIT 1); ROLLBACK;
\echo '--- forbidden as caisty_owner (triggers)'
BEGIN; SET LOCAL ROLE caisty_owner; DELETE FROM pos_receipts WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; DELETE FROM pos_sale_payments WHERE id = (SELECT id FROM pos_sale_payments ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; TRUNCATE pos_receipts CASCADE; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; TRUNCATE pos_sale_payments; ROLLBACK;
\echo '--- forbidden as superuser (triggers, incl. cascade of a device / organization)'
BEGIN; DELETE FROM pos_receipts WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; DELETE FROM devices WHERE id = (SELECT device_id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; DELETE FROM orgs WHERE id = (SELECT org_id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL caisty.disposable_test_db = 'on'; DELETE FROM pos_receipts WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
\set ON_ERROR_STOP 1

-- 5. Row counts (compare with the values recorded before 055; must be equal).
SELECT (SELECT count(*) FROM pos_receipts) AS receipts,
       (SELECT count(*) FROM pos_sale_payments) AS payments,
       (SELECT count(*) FROM pos_receipt_original_lines) AS original_lines,
       (SELECT count(*) FROM pos_receipt_events) AS receipt_events;
