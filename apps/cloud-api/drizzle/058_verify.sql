-- WAVE2-A: read-only verification of migration 058 (NOT yet run on any shared database).
-- Run as the bootstrap superuser (needs SET ROLE caisty_app). Every probe runs
-- in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 058_verify.sql
\pset pager off

-- 1. Objects, owners, triggers, SECURITY DEFINER.
SELECT c.relname, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('org_subscription_lifecycle', 'org_subscription_lifecycle_events')
ORDER BY 1;
SELECT tgrelid::regclass AS tbl, tgname FROM pg_trigger
WHERE tgrelid IN ('org_subscription_lifecycle'::regclass, 'org_subscription_lifecycle_events'::regclass)
  AND NOT tgisinternal ORDER BY 1, 2;
SELECT p.proname, p.prosecdef AS security_definer
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'org_subscription_lifecycle%' ORDER BY 1;

-- 2. Runtime role: lifecycle SELECT/INSERT/UPDATE only; events SELECT only.
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['org_subscription_lifecycle', 'org_subscription_lifecycle_events']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
ORDER BY 1, 2;

-- 3. Probes as caisty_app (each must fail except the last block; all rolled back).
\set ON_ERROR_STOP 0
-- 3a. no DELETE
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM org_subscription_lifecycle WHERE false; ROLLBACK;
-- 3b. no direct event writes
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_subscription_lifecycle_events (org_id, revision, action, state, plan, enforced, change_source, change_reason, updated_by_admin_user_id, updated_at) SELECT id, 99, 'expire', 'expired', 'pro', true, 'admin', 'probe probe probe', gen_random_uuid(), NOW() FROM orgs LIMIT 1; ROLLBACK;
-- 3c. trial not exactly 720 hours
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at, last_action, revision, change_source, change_reason) SELECT id, 'trialing', 'trial', NOW(), NOW() + interval '30 days 1 hour', 'start_trial', 1, 'self_service', 'probe probe probe' FROM orgs ORDER BY id LIMIT 1; ROLLBACK;
-- 3d. trial with a paid plan
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at, last_action, revision, change_source, change_reason) SELECT id, 'trialing', 'pro', NOW(), NOW() + interval '720 hours', 'start_trial', 1, 'self_service', 'probe probe probe' FROM orgs ORDER BY id LIMIT 1; ROLLBACK;
-- 3e. revision must start at 1
BEGIN; SET LOCAL ROLE caisty_app; INSERT INTO org_subscription_lifecycle (org_id, state, plan, last_action, revision, change_source, change_reason, updated_by_admin_user_id) SELECT o.id, 'active', 'pro', 'activate', 2, 'admin', 'probe probe probe', a.id FROM orgs o, admin_users a ORDER BY o.id LIMIT 1; ROLLBACK;
-- 3f. self_service may not change a row; trial dates immutable; no return to trial
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at, last_action, revision, change_source, change_reason, enforced) SELECT id, 'trialing', 'trial', NOW(), NOW() + interval '720 hours', 'start_trial', 1, 'self_service', 'probe probe probe', true FROM orgs ORDER BY id LIMIT 1;
UPDATE org_subscription_lifecycle SET revision = revision + 1, change_source = 'self_service', last_action = 'expire', state = 'expired' WHERE change_reason = 'probe probe probe';
ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at, last_action, revision, change_source, change_reason, enforced) SELECT id, 'trialing', 'trial', NOW(), NOW() + interval '720 hours', 'start_trial', 1, 'self_service', 'probe probe probe', true FROM orgs ORDER BY id LIMIT 1;
UPDATE org_subscription_lifecycle SET revision = revision + 1, change_source = 'admin', updated_by_admin_user_id = (SELECT id FROM admin_users LIMIT 1), last_action = 'activate', trial_ends_at = trial_ends_at + interval '720 hours', trial_started_at = trial_started_at + interval '720 hours' WHERE change_reason = 'probe probe probe';
ROLLBACK;
-- 3g. valid lifecycle: self-service trial → admin activate → admin expire; events by trigger
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at, last_action, revision, change_source, change_reason, enforced) SELECT id, 'trialing', 'trial', NOW(), NOW() + interval '720 hours', 'start_trial', 1, 'self_service', 'probe probe probe', true FROM orgs ORDER BY id LIMIT 1;
UPDATE org_subscription_lifecycle SET revision = 2, change_source = 'admin', updated_by_admin_user_id = (SELECT id FROM admin_users LIMIT 1), last_action = 'activate', state = 'active', plan = 'pro', current_period_start = NOW(), current_period_end = NOW() + interval '30 days', change_reason = 'probe probe probe 2' WHERE change_reason = 'probe probe probe';
UPDATE org_subscription_lifecycle SET revision = 3, last_action = 'expire', state = 'expired', change_reason = 'probe probe probe 3' WHERE change_reason = 'probe probe probe 2';
SELECT revision, action, state, previous_state, plan, previous_plan, enforced, change_source FROM org_subscription_lifecycle_events WHERE change_reason LIKE 'probe probe probe%' ORDER BY revision;
ROLLBACK;
\set ON_ERROR_STOP 1

-- 4. Nothing backfilled: expected 0 / 0 (every organization unmanaged).
SELECT (SELECT count(*) FROM org_subscription_lifecycle) AS lifecycles,
       (SELECT count(*) FROM org_subscription_lifecycle_events) AS events;
