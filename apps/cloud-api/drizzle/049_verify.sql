-- RECEIPT.PRESENTATION.CLOUD.1: read-only verification of migration 049.
-- Run as the bootstrap superuser (needs SET ROLE caisty_app). Every probe runs
-- in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 049_verify.sql
\pset pager off

-- 1. Objects, owner, triggers.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('pos_receipt_presentation_snapshots', 'org_receipt_assets')
ORDER BY 1;
SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger
WHERE tgrelid IN ('pos_receipt_presentation_snapshots'::regclass, 'org_receipt_assets'::regclass)
  AND NOT tgisinternal ORDER BY 1, 2;

-- 2. Runtime role privileges: expect SELECT, INSERT true; all others false.
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['pos_receipt_presentation_snapshots', 'org_receipt_assets']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
ORDER BY 1, 2;

-- 3. Live probes as caisty_app (each must fail; rolled back).
\set ON_ERROR_STOP 0
BEGIN; SET LOCAL ROLE caisty_app; UPDATE pos_receipt_presentation_snapshots SET schema_version = 1 WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM pos_receipt_presentation_snapshots WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; TRUNCATE pos_receipt_presentation_snapshots; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE org_receipt_assets SET byte_size = 1 WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_receipt_assets WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; TRUNCATE org_receipt_assets; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; ALTER TABLE org_receipt_assets DISABLE TRIGGER trg_org_receipt_assets_hash; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DROP TABLE pos_receipt_presentation_snapshots; ROLLBACK;
\set ON_ERROR_STOP 1

-- 4. Nothing was backfilled (expected 0 right after the migration).
SELECT (SELECT count(*) FROM pos_receipt_presentation_snapshots) AS snapshots,
       (SELECT count(*) FROM org_receipt_assets) AS assets;
