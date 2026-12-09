-- TAX.1 R2 rollback for 059 (operator only, as caisty_migrator, explicit approval).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 059_org_pos_version_policy.down.sql
-- Every organization returns to "not enforced". Receipts and sales untouched.
-- Refuses while any organization enforces the minimum (lift it first, audited).

DO $$
BEGIN
  IF to_regclass('public.org_pos_version_policy') IS NOT NULL
     AND EXISTS (SELECT 1 FROM org_pos_version_policy WHERE min_version_enforced) THEN
    RAISE EXCEPTION 'pos version policy: rollback refused while an organization enforces the minimum POS version';
  END IF;
END $$;

DROP TABLE IF EXISTS org_pos_version_policy;
DROP TABLE IF EXISTS org_pos_version_policy_events;
DROP FUNCTION IF EXISTS org_pos_version_policy_versioning();
DROP FUNCTION IF EXISTS org_pos_version_policy_record_event();
DROP FUNCTION IF EXISTS org_pos_version_policy_no_delete();
