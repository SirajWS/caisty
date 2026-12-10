-- WAVE2-A rollback for 058 (operator only, as caisty_migrator, explicit approval).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 058_org_subscription_lifecycle.down.sql
-- Every organization returns to "unmanaged" (never blocked). Licences, devices,
-- receipts and sales are untouched (the lifecycle never wrote to them).
-- Refuses while any organization is enforced (lift it first, audited), so a
-- rollback can never silently unblock or re-block registers, and while any
-- lifecycle event exists unless the operator confirms losing the audit trail:
--   psql ... -v confirm_drop_lifecycle_audit=yes -f 058_org_subscription_lifecycle.down.sql

DO $$
BEGIN
  IF to_regclass('public.org_subscription_lifecycle') IS NOT NULL
     AND EXISTS (SELECT 1 FROM org_subscription_lifecycle WHERE enforced) THEN
    RAISE EXCEPTION 'subscription lifecycle: rollback refused while an organization is enforced';
  END IF;
END $$;

\if :{?confirm_drop_lifecycle_audit}
\else
DO $$
BEGIN
  IF to_regclass('public.org_subscription_lifecycle_events') IS NOT NULL
     AND EXISTS (SELECT 1 FROM org_subscription_lifecycle_events) THEN
    RAISE EXCEPTION 'subscription lifecycle: rollback refused, lifecycle audit events exist (export them first; set confirm_drop_lifecycle_audit=yes)';
  END IF;
END $$;
\endif

DROP TABLE IF EXISTS org_subscription_lifecycle;
DROP TABLE IF EXISTS org_subscription_lifecycle_events;
DROP FUNCTION IF EXISTS org_subscription_lifecycle_versioning();
DROP FUNCTION IF EXISTS org_subscription_lifecycle_record_event();
DROP FUNCTION IF EXISTS org_subscription_lifecycle_no_delete();
