/**
 * TAX.1 VAT policy — READ-ONLY transition readiness for existing organizations.
 *
 * Lists every organization with its financial class, how many receipts were
 * recorded with the legacy VAT, and what blocks or needs attention before the
 * organization is moved to VAT version 2 through the audited superadmin path
 * (PUT /admin/orgs/:orgId/financial-gates). Issues SELECT statements only and
 * never changes anything; callers run it in a READ ONLY transaction.
 * Procedure: docs/TAX1-ORG-TRANSITION-PLAN.md (POS repository).
 */
import { sql } from "drizzle-orm";

import { FINANCIAL_STORAGE_PROBE } from "./financialStorageProbe.js";

export type Execute = (query: ReturnType<typeof sql>) => Promise<unknown>;

export type OrganizationFinancialClass =
  /** Version 2 on: new sales use the inclusive VAT calculation. */
  | "version2"
  /** Version 2 off, new sales still recorded with the legacy VAT (needs the transition). */
  | "legacy"
  /** Version 2 off, new sales blocked by the superadmin switch (no legacy VAT issued). */
  | "legacy_blocked";

export type TransitionBlocker =
  /** 052 missing: no organization can be switched at all. */
  | "migration_052_missing"
  /** 057 missing: the legacy checkout block cannot be set (version 2 activation still possible). */
  | "migration_057_missing"
  /** No business currency: the POS refuses every sale until the currency is configured. */
  | "business_currency_missing";

export type TransitionWarning =
  /** Registers report unsent sales: let them synchronize before the switch (they keep their stamp anyway). */
  | "devices_with_unsent_sales"
  /** Active registers with an unknown version: confirm they run a POS build with server gates. */
  | "device_version_unknown"
  /** Legacy receipts exist: refunds of them use the legacy path (accepted on QA only with V2 receipts). */
  | "legacy_receipts_present"
  /** Refunds stay off after activation unless the superadmin enables them explicitly. */
  | "refund_gate_off";

export type OrganizationTransitionRow = {
  orgId: string;
  name: string;
  createdAt: string | null;
  financialClass: OrganizationFinancialClass;
  gates: {
    revision: number;
    checkoutInclusiveVatReady: boolean;
    cloudPosRefundReady: boolean;
    legacyCheckoutBlocked: boolean;
    changeSource: "admin" | "onboarding" | null;
  };
  receipts: { legacy: number; version2: number; lastLegacySoldAt: string | null };
  devices: { active: number; unsentSales: number; appVersions: string[] };
  businessCurrency: string | null;
  blockers: TransitionBlocker[];
  warnings: TransitionWarning[];
};

export type TransitionReadinessReport = {
  generatedAt: string;
  storage: { gates052: boolean; policy057: boolean };
  totals: Record<OrganizationFinancialClass, number> & { legacyReceipts: number };
  organizations: OrganizationTransitionRow[];
};

type RawRow = Record<string, unknown>;

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Pure classification of one organization (unit-tested). */
export function classifyOrganizationTransition(
  raw: RawRow,
  storage: { gates052: boolean; policy057: boolean },
): OrganizationTransitionRow {
  const hasRow = raw.revision != null;
  const checkout = raw.checkout_inclusive_vat_ready === true;
  const refund = raw.cloud_pos_refund_ready === true;
  const blocked = raw.legacy_checkout_blocked === true;
  const financialClass: OrganizationFinancialClass = checkout ? "version2" : blocked ? "legacy_blocked" : "legacy";
  const appVersions = String(raw.app_versions ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .sort();
  const row: OrganizationTransitionRow = {
    orgId: String(raw.id),
    name: String(raw.name ?? ""),
    createdAt: iso(raw.created_at),
    financialClass,
    gates: {
      revision: hasRow ? n(raw.revision) : 0,
      checkoutInclusiveVatReady: checkout,
      cloudPosRefundReady: refund,
      legacyCheckoutBlocked: blocked,
      changeSource: !hasRow ? null : raw.change_source === "onboarding" ? "onboarding" : "admin",
    },
    receipts: {
      legacy: n(raw.legacy_receipts),
      version2: n(raw.v2_receipts),
      lastLegacySoldAt: iso(raw.last_legacy_sold_at),
    },
    devices: { active: n(raw.active_devices), unsentSales: n(raw.unsent_sales), appVersions },
    businessCurrency: raw.currency ? String(raw.currency) : null,
    blockers: [],
    warnings: [],
  };
  if (financialClass === "version2") {
    if (!refund) row.warnings.push("refund_gate_off");
    return row;
  }
  if (!storage.gates052) row.blockers.push("migration_052_missing");
  if (!storage.policy057) row.blockers.push("migration_057_missing");
  if (!row.businessCurrency) row.blockers.push("business_currency_missing");
  if (row.devices.unsentSales > 0) row.warnings.push("devices_with_unsent_sales");
  if (row.devices.active > 0 && appVersions.includes("unknown")) row.warnings.push("device_version_unknown");
  if (row.receipts.legacy > 0) row.warnings.push("legacy_receipts_present");
  row.warnings.push("refund_gate_off");
  return row;
}

const COMMON_COLUMNS = sql`
  o.id::text AS id, o.name, o.created_at,
  bp.currency,
  (SELECT count(*) FROM pos_receipts r WHERE r.org_id = o.id
     AND (r.financial_calculation_version IS NULL OR r.financial_calculation_version < 2)) AS legacy_receipts,
  (SELECT count(*) FROM pos_receipts r WHERE r.org_id = o.id
     AND r.financial_calculation_version >= 2) AS v2_receipts,
  (SELECT max(r.sold_at) FROM pos_receipts r WHERE r.org_id = o.id
     AND (r.financial_calculation_version IS NULL OR r.financial_calculation_version < 2)) AS last_legacy_sold_at,
  (SELECT count(*) FROM devices d WHERE d.org_id = o.id AND d.status = 'active' AND d.archived_at IS NULL) AS active_devices,
  (SELECT coalesce(sum(d.offline_queue_count), 0) FROM devices d
     WHERE d.org_id = o.id AND d.status = 'active' AND d.archived_at IS NULL) AS unsent_sales,
  (SELECT string_agg(DISTINCT coalesce(nullif(d.app_version, ''), 'unknown'), ',') FROM devices d
     WHERE d.org_id = o.id AND d.status = 'active' AND d.archived_at IS NULL) AS app_versions`;

/** Read-only report. Issues SELECT statements only. */
export async function loadTax1TransitionReadiness(
  execute: Execute,
  now: Date = new Date(),
): Promise<TransitionReadinessReport> {
  const probe = rowsOf<{ ok?: boolean; policy?: boolean }>(await execute(FINANCIAL_STORAGE_PROBE))[0];
  const storage = { gates052: probe?.ok === true, policy057: probe?.ok === true && probe?.policy === true };
  const query = storage.policy057
    ? sql`SELECT ${COMMON_COLUMNS}, g.revision, g.checkout_inclusive_vat_ready, g.cloud_pos_refund_ready,
            g.legacy_checkout_blocked, g.change_source
          FROM orgs o
          LEFT JOIN org_financial_gates g ON g.org_id = o.id
          LEFT JOIN business_profiles bp ON bp.org_id = o.id
          ORDER BY o.created_at, o.id`
    : storage.gates052
      ? sql`SELECT ${COMMON_COLUMNS}, g.revision, g.checkout_inclusive_vat_ready, g.cloud_pos_refund_ready
            FROM orgs o
            LEFT JOIN org_financial_gates g ON g.org_id = o.id
            LEFT JOIN business_profiles bp ON bp.org_id = o.id
            ORDER BY o.created_at, o.id`
      : sql`SELECT ${COMMON_COLUMNS}
            FROM orgs o
            LEFT JOIN business_profiles bp ON bp.org_id = o.id
            ORDER BY o.created_at, o.id`;
  const organizations = rowsOf<RawRow>(await execute(query)).map((r) => classifyOrganizationTransition(r, storage));
  const totals = { version2: 0, legacy: 0, legacy_blocked: 0, legacyReceipts: 0 };
  for (const o of organizations) {
    totals[o.financialClass] += 1;
    totals.legacyReceipts += o.receipts.legacy;
  }
  return { generatedAt: now.toISOString(), storage, totals, organizations };
}
