-- FINANCIAL.GATES.1: read-only verification of migration 052.
-- Run as the bootstrap superuser (needs SET ROLE caisty_app). Every probe runs
-- in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 052_verify.sql
\pset pager off

-- 1. Objects, owner, triggers, SECURITY DEFINER.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('org_financial_gates', 'org_financial_gate_events')
ORDER BY 1;
SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger
WHERE tgrelid IN ('org_financial_gates'::regclass, 'org_financial_gate_events'::regclass)
  AND NOT tgisinternal ORDER BY 1, 2;
SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer, p.proconfig
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'org_financial_gates%' ORDER BY 1;

-- 2. Runtime role privileges.
--    org_financial_gates: SELECT, INSERT, UPDATE true; everything else false.
--    org_financial_gate_events: SELECT true; everything else false.
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['org_financial_gates', 'org_financial_gate_events']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
ORDER BY 1, 2;

-- 3. Live probes as caisty_app (each must fail, except the last; rolled back).
\set ON_ERROR_STOP 0
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_financial_gates WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; TRUNCATE org_financial_gates; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_financial_gate_events (org_id, revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready, previous_checkout_inclusive_vat_ready, previous_cloud_pos_refund_ready, change_reason, updated_by_admin_user_id, updated_at) SELECT id, 99, true, true, false, false, 'probe probe probe', gen_random_uuid(), NOW() FROM orgs LIMIT 1; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE org_financial_gate_events SET revision = revision WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_financial_gate_events WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; ALTER TABLE org_financial_gates DISABLE TRIGGER trg_org_financial_gates_versioning; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DROP TABLE org_financial_gates; ROLLBACK;
-- Revision must start at 1; a reason (>= 10 characters) is required.
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_financial_gates (org_id, revision, change_reason, updated_by_admin_user_id) SELECT o.id, 2, 'probe probe probe', a.id FROM orgs o, admin_users a LIMIT 1; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_financial_gates (org_id, revision, change_reason, updated_by_admin_user_id) SELECT o.id, 1, 'short', a.id FROM orgs o, admin_users a LIMIT 1; ROLLBACK;
-- Revision must increase by exactly one.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_financial_gates (org_id, revision, change_reason, updated_by_admin_user_id) SELECT o.id, 1, 'probe probe probe', a.id FROM orgs o, admin_users a ORDER BY o.id LIMIT 1;
UPDATE org_financial_gates SET revision = revision + 2 WHERE change_reason = 'probe probe probe';
ROLLBACK;
-- Valid change: the audit row is written by the trigger, with previous values.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_financial_gates (org_id, revision, change_reason, updated_by_admin_user_id) SELECT o.id, 1, 'probe probe probe', a.id FROM orgs o, admin_users a ORDER BY o.id LIMIT 1;
UPDATE org_financial_gates SET revision = revision + 1, checkout_inclusive_vat_ready = true, change_reason = 'probe probe probe 2' WHERE change_reason = 'probe probe probe';
SELECT revision, checkout_inclusive_vat_ready, previous_checkout_inclusive_vat_ready, change_reason FROM org_financial_gate_events WHERE change_reason LIKE 'probe probe probe%' ORDER BY revision;
ROLLBACK;
\set ON_ERROR_STOP 1

-- 4. Nothing was backfilled (expected 0 right after the migration).
SELECT (SELECT count(*) FROM org_financial_gates) AS gates,
       (SELECT count(*) FROM org_financial_gate_events) AS events;
