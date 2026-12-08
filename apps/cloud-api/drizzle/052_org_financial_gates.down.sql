-- FINANCIAL.GATES.1 rollback for 052 (operator only, as caisty_migrator).
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 052_org_financial_gates.down.sql
-- Removes the organization financial gates and their audit trail: every
-- organization returns to the default (both gates disabled). Receipts and
-- refunds are untouched. Run only with explicit approval: the audit trail
-- cannot be recreated.

DROP TABLE IF EXISTS org_financial_gates;
DROP TABLE IF EXISTS org_financial_gate_events;
DROP FUNCTION IF EXISTS org_financial_gates_versioning();
DROP FUNCTION IF EXISTS org_financial_gates_record_event();
DROP FUNCTION IF EXISTS org_financial_gates_no_delete();
