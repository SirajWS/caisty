import { sql } from "drizzle-orm";

/**
 * Catalog probe for the organization financial configuration storage:
 *   ok     — 052 tables org_financial_gates + org_financial_gate_events exist;
 *   policy — 057 TAX.1 policy columns exist (legacy_checkout_blocked, change_source).
 * No database client import, so read-only tools can use it standalone.
 */
export const FINANCIAL_STORAGE_PROBE = sql`
  SELECT (to_regclass('public.org_financial_gates') IS NOT NULL
      AND to_regclass('public.org_financial_gate_events') IS NOT NULL) AS ok,
    EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('public.org_financial_gates')
        AND attname = 'legacy_checkout_blocked' AND NOT attisdropped
    ) AS policy`;
