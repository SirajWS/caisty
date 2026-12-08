-- RECEIPT.BRANDING.CLOUD.1: read-only verification of migration 050.
-- Run as the bootstrap superuser (needs SET ROLE caisty_app). Every probe runs
-- in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 050_verify.sql
\pset pager off

-- 1. Objects, owner, triggers, SECURITY DEFINER.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('org_receipt_branding', 'org_receipt_branding_history')
ORDER BY 1;
SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger
WHERE tgrelid IN ('org_receipt_branding'::regclass, 'org_receipt_branding_history'::regclass)
  AND NOT tgisinternal ORDER BY 1, 2;
SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer, p.proconfig
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'org_receipt_branding%' ORDER BY 1;

-- 2. Runtime role privileges.
--    org_receipt_branding: SELECT, INSERT, UPDATE true; DELETE, TRUNCATE, REFERENCES, TRIGGER false.
--    org_receipt_branding_history: SELECT true; everything else false.
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['org_receipt_branding', 'org_receipt_branding_history']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
ORDER BY 1, 2;

-- 3. Live probes as caisty_app (each must fail; rolled back).
\set ON_ERROR_STOP 0
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_receipt_branding WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; TRUNCATE org_receipt_branding; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_receipt_branding_history (org_id, version, updated_at) SELECT id, 99, NOW() FROM orgs LIMIT 1; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE org_receipt_branding_history SET version = version WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_receipt_branding_history WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; ALTER TABLE org_receipt_branding DISABLE TRIGGER trg_org_receipt_branding_versioning; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DROP TABLE org_receipt_branding; ROLLBACK;
-- Version must start at 1.
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_receipt_branding (org_id, version) SELECT id, 2 FROM orgs LIMIT 1; ROLLBACK;
-- An image reference that is not an asset of the same organization.
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_receipt_branding (org_id, version, logo_sha256) SELECT id, 1, repeat('a', 64) FROM orgs LIMIT 1; ROLLBACK;
-- Version must increase by exactly one; history is written by the trigger.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_receipt_branding (org_id, version, footer_note) SELECT id, 1, 'probe' FROM orgs ORDER BY id LIMIT 1;
UPDATE org_receipt_branding SET version = version + 2 WHERE footer_note = 'probe';
ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_receipt_branding (org_id, version, footer_note) SELECT id, 1, 'probe' FROM orgs ORDER BY id LIMIT 1;
UPDATE org_receipt_branding SET version = version + 1, footer_note = 'probe 2' WHERE footer_note = 'probe';
SELECT version, footer_note FROM org_receipt_branding_history WHERE footer_note LIKE 'probe%' ORDER BY version;
ROLLBACK;
\set ON_ERROR_STOP 1

-- 4. Nothing was backfilled (expected 0 right after the migration).
SELECT (SELECT count(*) FROM org_receipt_branding) AS branding,
       (SELECT count(*) FROM org_receipt_branding_history) AS history;
