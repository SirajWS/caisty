-- TAX.1 VAT policy: read-only verification of migration 057.
-- Run as the bootstrap superuser (needs SET ROLE caisty_app). Every probe runs
-- in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 057_verify.sql
-- Expected: section 1 lists the new columns and both constraints; in section 3
-- every probe marked REFUSED fails with "financial policy:" or a check
-- violation and every probe marked OK succeeds; section 4 equals the counts
-- before the migration (no backfill, nothing changed).
\pset pager off

-- 1. Columns and constraints.
SELECT table_name, column_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_name IN ('org_financial_gates', 'org_financial_gate_events')
  AND column_name IN ('legacy_checkout_blocked', 'previous_legacy_checkout_blocked', 'change_source', 'updated_by_admin_user_id')
ORDER BY 1, 2;
SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
WHERE conname IN ('org_financial_gates_source_chk', 'org_financial_gate_events_source_chk') ORDER BY 1;

-- 2. Runtime role privileges unchanged (gates: SELECT/INSERT/UPDATE; events: SELECT).
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['org_financial_gates', 'org_financial_gate_events']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
ORDER BY 1, 2;

-- 3. Live probes as caisty_app (rolled back).
\set ON_ERROR_STOP 0
-- REFUSED: onboarding default for an organization that was not created in this transaction.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, revision, change_reason, change_source)
SELECT o.id, true, 1, 'probe new organization default', 'onboarding' FROM orgs o
WHERE NOT EXISTS (SELECT 1 FROM org_financial_gates g WHERE g.org_id = o.id) ORDER BY o.id LIMIT 1;
ROLLBACK;
-- OK: organization created in this transaction gets its onboarding default; audit row written.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO orgs (id, name, slug) VALUES ('0570f000-0000-4000-8000-000000000001', 'probe 057', 'probe-057-a');
INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready, revision, change_reason, change_source)
VALUES ('0570f000-0000-4000-8000-000000000001', true, true, 1, 'probe new organization default', 'onboarding');
SELECT revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready, change_source, updated_by_admin_user_id IS NULL AS no_admin
FROM org_financial_gate_events WHERE org_id = '0570f000-0000-4000-8000-000000000001';
-- REFUSED: a later change keeps the onboarding source (must be an admin change).
UPDATE org_financial_gates SET revision = revision + 1, cloud_pos_refund_ready = false
WHERE org_id = '0570f000-0000-4000-8000-000000000001';
ROLLBACK;
-- REFUSED: onboarding row with an administrator, and onboarding row at revision 2.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO orgs (id, name, slug) VALUES ('0570f000-0000-4000-8000-000000000002', 'probe 057', 'probe-057-b');
INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, revision, change_reason, change_source, updated_by_admin_user_id)
SELECT '0570f000-0000-4000-8000-000000000002', true, 1, 'probe new organization default', 'onboarding', a.id FROM admin_users a LIMIT 1;
ROLLBACK;
-- REFUSED: organization that already has a device.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO orgs (id, name, slug) VALUES ('0570f000-0000-4000-8000-000000000003', 'probe 057', 'probe-057-c');
INSERT INTO devices (org_id, name) VALUES ('0570f000-0000-4000-8000-000000000003', 'probe');
INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, revision, change_reason, change_source)
VALUES ('0570f000-0000-4000-8000-000000000003', true, 1, 'probe new organization default', 'onboarding');
ROLLBACK;
-- Version 1 is never restored.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO orgs (id, name, slug) VALUES ('0570f000-0000-4000-8000-000000000004', 'probe 057', 'probe-057-d');
INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, revision, change_reason, updated_by_admin_user_id)
SELECT '0570f000-0000-4000-8000-000000000004', true, 1, 'probe admin enable', a.id FROM admin_users a ORDER BY a.id LIMIT 1;
SAVEPOINT s1;
-- REFUSED: version 2 off with legacy checkout allowed.
UPDATE org_financial_gates SET revision = 2, checkout_inclusive_vat_ready = false, change_reason = 'probe disable v2'
WHERE org_id = '0570f000-0000-4000-8000-000000000004';
ROLLBACK TO SAVEPOINT s1;
-- OK: version 2 off together with the legacy checkout block.
UPDATE org_financial_gates SET revision = 2, checkout_inclusive_vat_ready = false, legacy_checkout_blocked = true, change_reason = 'probe disable v2 blocked'
WHERE org_id = '0570f000-0000-4000-8000-000000000004';
SAVEPOINT s2;
-- REFUSED: lifting the block later (the organization had version 2 before).
UPDATE org_financial_gates SET revision = 3, legacy_checkout_blocked = false, change_reason = 'probe unblock legacy'
WHERE org_id = '0570f000-0000-4000-8000-000000000004';
ROLLBACK TO SAVEPOINT s2;
SELECT revision, checkout_inclusive_vat_ready, legacy_checkout_blocked, previous_legacy_checkout_blocked, change_source
FROM org_financial_gate_events WHERE org_id = '0570f000-0000-4000-8000-000000000004' ORDER BY revision;
ROLLBACK;
-- OK: a legacy organization (never version 2) can be blocked and unblocked by an administrator.
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO orgs (id, name, slug) VALUES ('0570f000-0000-4000-8000-000000000005', 'probe 057', 'probe-057-e');
INSERT INTO org_financial_gates (org_id, legacy_checkout_blocked, revision, change_reason, updated_by_admin_user_id)
SELECT '0570f000-0000-4000-8000-000000000005', true, 1, 'probe block legacy', a.id FROM admin_users a ORDER BY a.id LIMIT 1;
UPDATE org_financial_gates SET revision = 2, legacy_checkout_blocked = false, change_reason = 'probe unblock legacy'
WHERE org_id = '0570f000-0000-4000-8000-000000000005';
SELECT revision, legacy_checkout_blocked, previous_legacy_checkout_blocked FROM org_financial_gate_events
WHERE org_id = '0570f000-0000-4000-8000-000000000005' ORDER BY revision;
ROLLBACK;
\set ON_ERROR_STOP 1

-- 4. No backfill: existing rows keep their values.
SELECT count(*) AS gates,
       count(*) FILTER (WHERE legacy_checkout_blocked) AS blocked,
       count(*) FILTER (WHERE change_source <> 'admin') AS non_admin
FROM org_financial_gates;
SELECT count(*) AS events FROM org_financial_gate_events;
