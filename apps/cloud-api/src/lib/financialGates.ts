/**
 * FINANCIAL.GATES.1 — organization-scoped financial readiness gates.
 *
 *   checkoutInclusiveVatReady (POS_CHECKOUT_INCLUSIVE_VAT_READY)
 *   cloudPosRefundReady       (CLOUD_POS_REFUND_READY)
 *
 * Server-authoritative: the value for an organization lives only here
 * (org_financial_gates, migration 052). Default disabled: no row, missing
 * storage (052 not applied) or any read error → both gates false (fail
 * closed). Changes are platform-superadmin only, need a reason, use
 * optimistic concurrency (revision) and are audited by the database
 * (org_financial_gate_events, append-only trigger). Never touches receipts
 * or refunds.
 */
import { sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { FINANCIAL_STORAGE_PROBE } from "./financialStorageProbe.js";

/** How long a device may use a received configuration before it must refresh it. */
export const FINANCIAL_GATE_MAX_AGE_SECONDS = 24 * 60 * 60;

export type OrgFinancialGates = {
  orgId: string;
  checkoutInclusiveVatReady: boolean;
  cloudPosRefundReady: boolean;
  /**
   * TAX.1 policy (057): superadmin switch for a legacy organization (version 2
   * off). When true, POS registers block NEW sales instead of recording them
   * with the legacy VAT. Default false; always false without 057.
   */
  legacyCheckoutBlocked: boolean;
  /** Who wrote the current revision: "admin" (superadmin) or "onboarding" (server-side org creation). */
  changeSource: "admin" | "onboarding" | null;
  /** 0 = never configured (default). */
  revision: number;
  updatedAt: string | null;
  /** "server" = stored row; "default" = no row; "unavailable" = storage missing/unreadable. */
  source: "server" | "default" | "unavailable";
};

export type OrgFinancialGateEvent = {
  revision: number;
  checkoutInclusiveVatReady: boolean;
  cloudPosRefundReady: boolean;
  previousCheckoutInclusiveVatReady: boolean;
  previousCloudPosRefundReady: boolean;
  legacyCheckoutBlocked: boolean;
  previousLegacyCheckoutBlocked: boolean;
  changeSource: "admin" | "onboarding";
  changeReason: string;
  updatedByAdminUserId: string;
  updatedAt: string;
};

const RECHECK_MS = 60_000;
/** value = 052 tables present; policy = 057 columns present. */
let availability: { value: boolean; policy: boolean; checkedAt: number } | null = null;

type Exec = (query: ReturnType<typeof sql>) => Promise<unknown>;
let exec: Exec = (query) => db.execute(query);

/** Tests only. */
export function __setFinancialGatesExecutorForTests(fn: Exec | null): void {
  exec = fn ?? ((query) => db.execute(query));
  availability = null;
}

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

export function defaultFinancialGates(
  orgId: string,
  source: OrgFinancialGates["source"] = "default",
): OrgFinancialGates {
  return {
    orgId,
    checkoutInclusiveVatReady: false,
    cloudPosRefundReady: false,
    legacyCheckoutBlocked: false,
    changeSource: null,
    revision: 0,
    updatedAt: null,
    source,
  };
}

export { FINANCIAL_STORAGE_PROBE };

async function probeStorage(): Promise<{ value: boolean; policy: boolean }> {
  const now = Date.now();
  if (
    availability &&
    ((availability.value && availability.policy) || now - availability.checkedAt < RECHECK_MS)
  ) {
    return availability;
  }
  let value = false;
  let policy = false;
  try {
    const rows = rowsOf<{ ok: boolean; policy?: boolean }>(await exec(FINANCIAL_STORAGE_PROBE));
    value = rows[0]?.ok === true;
    policy = value && rows[0]?.policy === true;
  } catch {
    value = false;
  }
  availability = { value, policy, checkedAt: now };
  return availability;
}

export async function financialGatesStorageAvailable(): Promise<boolean> {
  return (await probeStorage()).value;
}

/** Migration 057 (TAX.1 policy columns) present. */
export async function financialPolicyStorageAvailable(): Promise<boolean> {
  return (await probeStorage()).policy;
}

/** Current gates of exactly this organization. Never throws; fails closed. */
export async function loadOrgFinancialGates(orgId: string): Promise<OrgFinancialGates> {
  if (!orgId) return defaultFinancialGates("", "unavailable");
  const storage = await probeStorage();
  if (!storage.value) return defaultFinancialGates(orgId, "unavailable");
  try {
    const rows = rowsOf<{
      org_id: string;
      checkout_inclusive_vat_ready: boolean;
      cloud_pos_refund_ready: boolean;
      legacy_checkout_blocked?: boolean;
      change_source?: string;
      revision: number;
      updated_at: unknown;
    }>(
      await exec(
        storage.policy
          ? sql`
        SELECT org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready, revision, updated_at,
               legacy_checkout_blocked, change_source
        FROM org_financial_gates WHERE org_id = ${orgId} LIMIT 1`
          : sql`
        SELECT org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready, revision, updated_at
        FROM org_financial_gates WHERE org_id = ${orgId} LIMIT 1`,
      ),
    );
    const row = rows[0];
    if (!row) return defaultFinancialGates(orgId, "default");
    if (String(row.org_id) !== orgId) return defaultFinancialGates(orgId, "unavailable");
    return {
      orgId,
      checkoutInclusiveVatReady: row.checkout_inclusive_vat_ready === true,
      cloudPosRefundReady: row.cloud_pos_refund_ready === true,
      legacyCheckoutBlocked: storage.policy && row.legacy_checkout_blocked === true,
      changeSource: row.change_source === "onboarding" ? "onboarding" : "admin",
      revision: Number(row.revision) || 0,
      updatedAt: iso(row.updated_at),
      source: "server",
    };
  } catch {
    return defaultFinancialGates(orgId, "unavailable");
  }
}

export async function listOrgFinancialGateEvents(orgId: string): Promise<OrgFinancialGateEvent[]> {
  const storage = await probeStorage();
  if (!storage.value) return [];
  const rows = rowsOf<Record<string, unknown>>(
    await exec(
      storage.policy
        ? sql`
      SELECT revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
             previous_checkout_inclusive_vat_ready, previous_cloud_pos_refund_ready,
             legacy_checkout_blocked, previous_legacy_checkout_blocked, change_source,
             change_reason, updated_by_admin_user_id, updated_at
      FROM org_financial_gate_events WHERE org_id = ${orgId}
      ORDER BY revision DESC LIMIT 100`
        : sql`
      SELECT revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
             previous_checkout_inclusive_vat_ready, previous_cloud_pos_refund_ready,
             change_reason, updated_by_admin_user_id, updated_at
      FROM org_financial_gate_events WHERE org_id = ${orgId}
      ORDER BY revision DESC LIMIT 100`,
    ),
  );
  return rows.map((r) => ({
    revision: Number(r.revision),
    checkoutInclusiveVatReady: r.checkout_inclusive_vat_ready === true,
    cloudPosRefundReady: r.cloud_pos_refund_ready === true,
    previousCheckoutInclusiveVatReady: r.previous_checkout_inclusive_vat_ready === true,
    previousCloudPosRefundReady: r.previous_cloud_pos_refund_ready === true,
    legacyCheckoutBlocked: r.legacy_checkout_blocked === true,
    previousLegacyCheckoutBlocked: r.previous_legacy_checkout_blocked === true,
    changeSource: r.change_source === "onboarding" ? ("onboarding" as const) : ("admin" as const),
    changeReason: String(r.change_reason ?? ""),
    updatedByAdminUserId: String(r.updated_by_admin_user_id ?? ""),
    updatedAt: iso(r.updated_at) ?? "",
  }));
}

export type SaveOrgFinancialGatesInput = {
  orgId: string;
  adminUserId: string;
  /** Revision the administrator started from (0 = never configured). */
  expectedRevision: unknown;
  checkoutInclusiveVatReady: unknown;
  cloudPosRefundReady: unknown;
  /**
   * TAX.1 policy (057), optional: omitted = keep the current value. true =
   * block new POS sales while version 2 is off (legacy organization switch).
   */
  legacyCheckoutBlocked?: unknown;
  reason: unknown;
};

export type SaveOrgFinancialGatesResult =
  | { ok: true; gates: OrgFinancialGates }
  | { ok: false; code: "invalid_request"; message: string }
  | { ok: false; code: "org_not_found" }
  | { ok: false; code: "revision_conflict"; current: OrgFinancialGates }
  | { ok: false; code: "version1_restore_refused"; message: string }
  | { ok: false; code: "policy_unavailable"; message: string }
  | { ok: false; code: "unavailable" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VERSION1_RESTORE_MESSAGE =
  "Version 1 checkout is never restored: disabling version 2 requires legacyCheckoutBlocked: true (new sales are blocked instead).";

export function validateFinancialGatesChange(input: SaveOrgFinancialGatesInput):
  | {
      ok: true;
      expectedRevision: number;
      checkout: boolean;
      refund: boolean;
      /** null = keep the current value. */
      legacyCheckoutBlocked: boolean | null;
      reason: string;
    }
  | { ok: false; message: string } {
  if (!UUID.test(String(input.orgId || ""))) return { ok: false, message: "orgId must be a UUID." };
  if (!UUID.test(String(input.adminUserId || ""))) return { ok: false, message: "Administrator required." };
  const expected = input.expectedRevision;
  if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0) {
    return { ok: false, message: "expectedRevision must be a non-negative integer." };
  }
  if (typeof input.checkoutInclusiveVatReady !== "boolean" || typeof input.cloudPosRefundReady !== "boolean") {
    return { ok: false, message: "Both gates must be given explicitly as true or false." };
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) {
    return { ok: false, message: "A reason of 10 to 500 characters is required." };
  }
  if (input.legacyCheckoutBlocked !== undefined && typeof input.legacyCheckoutBlocked !== "boolean") {
    return { ok: false, message: "legacyCheckoutBlocked must be true or false when given." };
  }
  return {
    ok: true,
    expectedRevision: expected,
    checkout: input.checkoutInclusiveVatReady,
    refund: input.cloudPosRefundReady,
    legacyCheckoutBlocked:
      typeof input.legacyCheckoutBlocked === "boolean" ? input.legacyCheckoutBlocked : null,
    reason,
  };
}

/** Superadmin change; the database writes the audit event. */
export async function saveOrgFinancialGates(
  input: SaveOrgFinancialGatesInput,
): Promise<SaveOrgFinancialGatesResult> {
  const valid = validateFinancialGatesChange(input);
  if (!valid.ok) return { ok: false, code: "invalid_request", message: valid.message };
  const storage = await probeStorage();
  if (!storage.value) return { ok: false, code: "unavailable" };

  const org = rowsOf<{ id: string }>(await exec(sql`SELECT id FROM orgs WHERE id = ${input.orgId} LIMIT 1`));
  if (!org[0]) return { ok: false, code: "org_not_found" };

  // TAX.1 policy: version 1 is never restored. The database (057) enforces the
  // same rule including the audit history; this check gives a clear answer.
  const before = await loadOrgFinancialGates(input.orgId);
  if (before.source === "unavailable") return { ok: false, code: "unavailable" };
  if (before.revision !== valid.expectedRevision) {
    return { ok: false, code: "revision_conflict", current: before };
  }
  const blocked = valid.legacyCheckoutBlocked ?? before.legacyCheckoutBlocked;
  if (!storage.policy && valid.legacyCheckoutBlocked === true) {
    return {
      ok: false,
      code: "policy_unavailable",
      message: "The legacy checkout block needs migration 057.",
    };
  }
  if (before.checkoutInclusiveVatReady && !valid.checkout && !blocked) {
    return { ok: false, code: "version1_restore_refused", message: VERSION1_RESTORE_MESSAGE };
  }

  let written: unknown[] = [];
  try {
    if (storage.policy) {
      written =
        valid.expectedRevision === 0
          ? rowsOf(
              await exec(sql`
                INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
                  revision, change_reason, updated_by_admin_user_id, legacy_checkout_blocked, change_source)
                VALUES (${input.orgId}, ${valid.checkout}, ${valid.refund}, 1, ${valid.reason}, ${input.adminUserId},
                  ${blocked}, 'admin')
                ON CONFLICT (org_id) DO NOTHING
                RETURNING org_id`),
            )
          : rowsOf(
              await exec(sql`
                UPDATE org_financial_gates
                SET checkout_inclusive_vat_ready = ${valid.checkout},
                    cloud_pos_refund_ready = ${valid.refund},
                    revision = revision + 1,
                    change_reason = ${valid.reason},
                    updated_by_admin_user_id = ${input.adminUserId},
                    legacy_checkout_blocked = ${blocked},
                    change_source = 'admin'
                WHERE org_id = ${input.orgId} AND revision = ${valid.expectedRevision}
                RETURNING org_id`),
            );
    } else {
      written =
        valid.expectedRevision === 0
          ? rowsOf(
              await exec(sql`
                INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
                  revision, change_reason, updated_by_admin_user_id)
                VALUES (${input.orgId}, ${valid.checkout}, ${valid.refund}, 1, ${valid.reason}, ${input.adminUserId})
                ON CONFLICT (org_id) DO NOTHING
                RETURNING org_id`),
            )
          : rowsOf(
              await exec(sql`
                UPDATE org_financial_gates
                SET checkout_inclusive_vat_ready = ${valid.checkout},
                    cloud_pos_refund_ready = ${valid.refund},
                    revision = revision + 1,
                    change_reason = ${valid.reason},
                    updated_by_admin_user_id = ${input.adminUserId}
                WHERE org_id = ${input.orgId} AND revision = ${valid.expectedRevision}
                RETURNING org_id`),
            );
    }
  } catch (err) {
    if (String((err as { message?: unknown })?.message ?? "").includes("financial policy:")) {
      return { ok: false, code: "version1_restore_refused", message: VERSION1_RESTORE_MESSAGE };
    }
    return { ok: false, code: "unavailable" };
  }
  const current = await loadOrgFinancialGates(input.orgId);
  if (written.length === 0) return { ok: false, code: "revision_conflict", current };
  return { ok: true, gates: current };
}

/**
 * A refund request whose idempotency key already produced an event for this
 * organization is a replay: it must still return its stored result after a
 * gate was disabled (offline/pending retry safety). Fails closed on error.
 */
export async function refundEventAlreadyRecorded(orgId: string, eventId: string): Promise<boolean> {
  if (!UUID.test(eventId) || !UUID.test(orgId)) return false;
  try {
    const rows = rowsOf(
      await exec(sql`
        SELECT 1 AS hit FROM pos_receipt_events WHERE org_id = ${orgId} AND event_id = ${eventId} LIMIT 1`),
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Payload for POS devices: bound to the device's organization, with freshness data. */
export function posFinancialGatesPayload(
  gates: OrgFinancialGates,
  device: { orgId: string; deviceId: string },
  now: Date = new Date(),
) {
  return {
    ok: true as const,
    orgId: device.orgId,
    deviceId: device.deviceId,
    gates: {
      checkoutInclusiveVatReady: gates.orgId === device.orgId && gates.checkoutInclusiveVatReady,
      cloudPosRefundReady: gates.orgId === device.orgId && gates.cloudPosRefundReady,
      // TAX.1 policy: a legacy organization switched by the superadmin blocks
      // new sales (POS) instead of recording them with the legacy VAT.
      legacyCheckoutBlocked: gates.orgId === device.orgId && gates.legacyCheckoutBlocked,
    },
    revision: gates.revision,
    source: gates.source,
    issuedAt: now.toISOString(),
    maxAgeSeconds: FINANCIAL_GATE_MAX_AGE_SECONDS,
  };
}
