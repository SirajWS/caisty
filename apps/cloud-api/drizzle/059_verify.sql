-- TAX.1 R2: read-only verification of migration 059 (NOT yet run anywhere).
-- Run as the bootstrap superuser (needs SET ROLE caisty_app). Every probe runs
-- in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 059_verify.sql
\pset pager off

-- 1. Objects, triggers, SECURITY DEFINER.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('org_pos_version_policy', 'org_pos_version_policy_events')
ORDER BY 1;
SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger
WHERE tgrelid IN ('org_pos_version_policy'::regclass, 'org_pos_version_policy_events'::regclass)
  AND NOT tgisinternal ORDER BY 1, 2;
SELECT p.proname, p.prosecdef AS security_definer
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'org_pos_version_policy%' ORDER BY 1;

-- 2. Runtime role: policy SELECT/INSERT/UPDATE only; events SELECT only.
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['org_pos_version_policy', 'org_pos_version_policy_events']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
ORDER BY 1, 2;

-- 3. Probes as caisty_app (each must fail except the last; rolled back).
\set ON_ERROR_STOP 0
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_pos_version_policy WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_pos_version_policy_events (org_id, revision, min_version_enforced, previous_min_version_enforced, change_source, change_reason, updated_by_admin_user_id, updated_at) SELECT id, 99, true, false, 'admin', 'probe probe probe', gen_random_uuid(), NOW() FROM orgs LIMIT 1; ROLLBACK;
-- Onboarding row for an EXISTING organization is refused.
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_pos_version_policy (org_id, min_version_enforced, revision, change_source, change_reason) SELECT id, true, 1, 'onboarding', 'probe probe probe' FROM orgs ORDER BY id LIMIT 1; ROLLBACK;
-- Revision must start at 1.
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_pos_version_policy (org_id, revision, change_reason, updated_by_admin_user_id) SELECT o.id, 2, 'probe probe probe', a.id FROM orgs o, admin_users a LIMIT 1; ROLLBACK;
-- Valid admin change: audit row written by the trigger.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_pos_version_policy (org_id, revision, change_reason, updated_by_admin_user_id) SELECT o.id, 1, 'probe probe probe', a.id FROM orgs o, admin_users a ORDER BY o.id LIMIT 1;
UPDATE org_pos_version_policy SET revision = revision + 1, min_version_enforced = true, change_reason = 'probe probe probe 2' WHERE change_reason = 'probe probe probe';
SELECT revision, min_version_enforced, previous_min_version_enforced, change_source FROM org_pos_version_policy_events WHERE change_reason LIKE 'probe probe probe%' ORDER BY revision;
ROLLBACK;
\set ON_ERROR_STOP 1

-- 4. Nothing backfilled: expected 0 / 0 (no organization enforced).
SELECT (SELECT count(*) FROM org_pos_version_policy) AS policies,
       (SELECT count(*) FROM org_pos_version_policy_events) AS events;
