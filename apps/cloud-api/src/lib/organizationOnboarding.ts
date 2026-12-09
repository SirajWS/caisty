/**
 * TAX.1 VAT policy — authoritative server-side organization creation.
 *
 * Every NEW organization (Portal password registration, Google sign-up, admin
 * "create customer") is created here, together with its financial
 * configuration, in ONE database transaction:
 *
 *   - checkout_inclusive_vat_ready = TRUE (VAT version 2 before the first sale);
 *   - cloud_pos_refund_ready = TRUE only if every refund prerequisite that the
 *     refund implementation depends on is present (see REFUND_PREREQUISITES);
 *     otherwise FALSE and the missing prerequisites are written into the
 *     audited change reason;
 *   - legacy_checkout_blocked = FALSE (irrelevant while version 2 is on);
 *   - change_source = 'onboarding', no administrator, revision 1; the
 *     database trigger (057) writes the audit event and refuses an onboarding
 *     row for any organization not created in the same transaction.
 *
 * Fail closed: if the configuration cannot be written (migration 052/057
 * missing, database error) the transaction rolls back and NO organization is
 * created. An organization without a financial configuration would read the
 * default (version 2 off) and record legacy VAT, which the owner policy
 * forbids. Idempotent: a second call for the same organization inserts nothing
 * and returns the stored state (ON CONFLICT DO NOTHING; no second event).
 *
 * Existing organizations are never touched by this module.
 */
import { sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { orgs } from "../db/schema/orgs.js";
import { FINANCIAL_STORAGE_PROBE } from "./financialStorageProbe.js";
import { currentGlobalMinimumPosVersion, POS_VERSION_POLICY_STORAGE_PROBE } from "./posVersionPolicy.js";

export const NEW_ORGANIZATION_DEFAULT_REASON = "new organization default";

/**
 * Prerequisites of POST /pos/receipts/:id/refunds (posRefundService) that are
 * properties of the database, checked inside the onboarding transaction:
 *   refund_events_storage     pos_receipt_events (refund events, replay source)
 *   refund_idempotency_index  uq_pos_receipt_events_event_id (one event per idempotency key)
 *   original_lines_storage    pos_receipt_original_lines (authoritative V2 lines to allocate refunds)
 *   receipt_immutability      054 triggers: receipts immutable, lines and events append-only
 * Per-request prerequisites (refund grant, employee session with refund
 * permission, receipt status, single tender) are enforced on every refund and
 * do not depend on the organization's configuration. Receipts of a new
 * organization are all version 2, so the authoritative refund path applies.
 */
export const REFUND_PREREQUISITES = [
  "refund_events_storage",
  "refund_idempotency_index",
  "original_lines_storage",
  "receipt_immutability",
] as const;
export type RefundPrerequisite = (typeof REFUND_PREREQUISITES)[number];

const IMMUTABILITY_TRIGGERS = [
  "trg_pos_receipts_immutable",
  "trg_pos_receipt_original_lines_append_only",
  "trg_pos_receipt_events_append_only",
];

export type Execute = (query: ReturnType<typeof sql>) => Promise<unknown>;

export class FinancialOnboardingError extends Error {
  readonly code = "financial_onboarding_unavailable";
  constructor(message: string) {
    super(message);
    this.name = "FinancialOnboardingError";
  }
}

export function isFinancialOnboardingError(err: unknown): err is FinancialOnboardingError {
  return err instanceof FinancialOnboardingError;
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

/** Which refund prerequisites are missing (empty = all satisfied). */
export async function missingRefundPrerequisites(execute: Execute): Promise<RefundPrerequisite[]> {
  const row = rowsOf<Record<string, unknown>>(
    await execute(sql`
      SELECT to_regclass('public.pos_receipt_events') IS NOT NULL AS refund_events_storage,
             to_regclass('public.uq_pos_receipt_events_event_id') IS NOT NULL AS refund_idempotency_index,
             to_regclass('public.pos_receipt_original_lines') IS NOT NULL AS original_lines_storage,
             (SELECT count(DISTINCT tgname) FROM pg_trigger
               WHERE NOT tgisinternal AND tgenabled <> 'D'
                 AND tgname IN (${sql.join(IMMUTABILITY_TRIGGERS.map((t) => sql`${t}`), sql`, `)}))
               = ${IMMUTABILITY_TRIGGERS.length} AS receipt_immutability`),
  )[0];
  if (!row) return [...REFUND_PREREQUISITES];
  return REFUND_PREREQUISITES.filter((p) => row[p] !== true);
}

export function newOrganizationDefaultReason(missing: readonly RefundPrerequisite[]): string {
  return missing.length === 0
    ? `${NEW_ORGANIZATION_DEFAULT_REASON}: VAT version 2 on, refunds on`
    : `${NEW_ORGANIZATION_DEFAULT_REASON}: VAT version 2 on, refunds off (missing: ${missing.join(", ")})`;
}

export type NewOrganizationFinancialConfiguration = {
  orgId: string;
  checkoutInclusiveVatReady: true;
  cloudPosRefundReady: boolean;
  missingRefundPrerequisites: RefundPrerequisite[];
  /** false = the organization already had its configuration (idempotent repeat). */
  created: boolean;
};

/**
 * Writes the onboarding financial configuration of a NEW organization. Must
 * run in the transaction that inserted the organization. Throws
 * FinancialOnboardingError (→ caller's transaction rolls back) when the
 * configuration cannot be written or read back as version 2.
 */
export async function initializeNewOrganizationFinancialConfiguration(
  execute: Execute,
  orgId: string,
): Promise<NewOrganizationFinancialConfiguration> {
  if (!orgId) throw new FinancialOnboardingError("organization id missing");
  const storage = rowsOf<{ ok?: boolean; policy?: boolean }>(await execute(FINANCIAL_STORAGE_PROBE))[0];
  if (storage?.ok !== true || storage?.policy !== true) {
    throw new FinancialOnboardingError("financial configuration storage (migrations 052/057) unavailable");
  }
  const missing = await missingRefundPrerequisites(execute);
  const refund = missing.length === 0;
  const inserted = rowsOf<{ org_id: string }>(
    await execute(sql`
      INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
        legacy_checkout_blocked, revision, change_reason, updated_by_admin_user_id, change_source)
      VALUES (${orgId}, TRUE, ${refund}, FALSE, 1, ${newOrganizationDefaultReason(missing)}, NULL, 'onboarding')
      ON CONFLICT (org_id) DO NOTHING
      RETURNING org_id`),
  );
  const stored = rowsOf<{ checkout_inclusive_vat_ready: boolean; cloud_pos_refund_ready: boolean }>(
    await execute(sql`
      SELECT checkout_inclusive_vat_ready, cloud_pos_refund_ready
      FROM org_financial_gates WHERE org_id = ${orgId} LIMIT 1`),
  )[0];
  if (!stored || stored.checkout_inclusive_vat_ready !== true) {
    throw new FinancialOnboardingError("organization financial configuration is not version 2");
  }
  return {
    orgId,
    checkoutInclusiveVatReady: true,
    cloudPosRefundReady: stored.cloud_pos_refund_ready === true,
    missingRefundPrerequisites: inserted.length > 0 ? missing : [],
    created: inserted.length > 0,
  };
}

export type NewOrganizationPosVersionPolicy = {
  /** true = the organization enforces the global minimum POS version from creation. */
  minVersionEnforced: boolean;
  /** Global minimum at creation; null = none set (nothing written, nothing enforced). */
  globalMinimumVersion: string | null;
  created: boolean;
};

export function newOrganizationPosVersionReason(globalMinimum: string): string {
  return `${NEW_ORGANIZATION_DEFAULT_REASON}: minimum POS version enforced (global minimum ${globalMinimum})`;
}

/**
 * TAX.1 R2 — minimum POS version for a NEW organization (same transaction).
 * No global minimum → nothing is written and nothing is enforced (default).
 * With a global minimum the organization opts in from creation; if the
 * setting cannot be stored (migration 059 missing, database error) the
 * creation fails closed like the financial configuration.
 */
export async function initializeNewOrganizationPosVersionPolicy(
  execute: Execute,
  orgId: string,
  globalMinimum: string | null,
): Promise<NewOrganizationPosVersionPolicy> {
  if (!globalMinimum) return { minVersionEnforced: false, globalMinimumVersion: null, created: false };
  const storage = rowsOf<{ ok?: boolean }>(await execute(POS_VERSION_POLICY_STORAGE_PROBE))[0];
  if (storage?.ok !== true) {
    throw new FinancialOnboardingError("minimum POS version storage (migration 059) unavailable");
  }
  const inserted = rowsOf<{ org_id: string }>(
    await execute(sql`
      INSERT INTO org_pos_version_policy (org_id, min_version_enforced, revision, change_source,
        change_reason, updated_by_admin_user_id)
      VALUES (${orgId}, TRUE, 1, 'onboarding', ${newOrganizationPosVersionReason(globalMinimum)}, NULL)
      ON CONFLICT (org_id) DO NOTHING
      RETURNING org_id`),
  );
  const stored = rowsOf<{ min_version_enforced: boolean }>(
    await execute(sql`SELECT min_version_enforced FROM org_pos_version_policy WHERE org_id = ${orgId} LIMIT 1`),
  )[0];
  if (!stored || stored.min_version_enforced !== true) {
    throw new FinancialOnboardingError("organization minimum POS version setting was not stored");
  }
  return { minVersionEnforced: true, globalMinimumVersion: globalMinimum, created: inserted.length > 0 };
}

type OrgRow = typeof orgs.$inferSelect;

export type OrganizationCreationDeps = {
  /** Runs `fn` in one database transaction (default: drizzle db.transaction). */
  transaction: <T>(
    fn: (tx: { insertOrg: (v: { name: string; slug: string }) => Promise<OrgRow>; execute: Execute }) => Promise<T>,
  ) => Promise<T>;
  /** TAX.1 R2: global minimum POS version (default: CAISTY_POS_MIN_SUPPORTED_VERSION). */
  globalMinimumPosVersion?: () => string | null;
};

const defaultDeps: OrganizationCreationDeps = {
  transaction: (fn) =>
    db.transaction(async (tx) =>
      fn({
        insertOrg: async (values) => {
          const [org] = await tx.insert(orgs).values(values).returning();
          return org;
        },
        execute: (query) => tx.execute(query),
      }),
    ),
};

/**
 * The single authoritative way to create an organization: the organization
 * row and its financial configuration commit together or not at all.
 */
export async function createOrganizationWithFinancialDefaults(
  values: { name: string; slug: string },
  deps: OrganizationCreationDeps = defaultDeps,
): Promise<{
  org: OrgRow;
  financial: NewOrganizationFinancialConfiguration;
  posVersion: NewOrganizationPosVersionPolicy;
}> {
  const globalMinimum = (deps.globalMinimumPosVersion ?? currentGlobalMinimumPosVersion)();
  return deps.transaction(async (tx) => {
    const org = await tx.insertOrg(values);
    if (!org?.id) throw new FinancialOnboardingError("organization was not created");
    const financial = await initializeNewOrganizationFinancialConfiguration(tx.execute, org.id);
    const posVersion = await initializeNewOrganizationPosVersionPolicy(tx.execute, org.id, globalMinimum);
    return { org, financial, posVersion };
  });
}
