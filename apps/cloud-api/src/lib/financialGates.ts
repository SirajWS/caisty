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

/** How long a device may use a received configuration before it must refresh it. */
export const FINANCIAL_GATE_MAX_AGE_SECONDS = 24 * 60 * 60;

export type OrgFinancialGates = {
  orgId: string;
  checkoutInclusiveVatReady: boolean;
  cloudPosRefundReady: boolean;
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
  changeReason: string;
  updatedByAdminUserId: string;
  updatedAt: string;
};

const RECHECK_MS = 60_000;
let availability: { value: boolean; checkedAt: number } | null = null;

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
    revision: 0,
    updatedAt: null,
    source,
  };
}

export async function financialGatesStorageAvailable(): Promise<boolean> {
  const now = Date.now();
  if (availability && (availability.value || now - availability.checkedAt < RECHECK_MS)) {
    return availability.value;
  }
  let ok = false;
  try {
    const rows = rowsOf<{ ok: boolean }>(
      await exec(sql`
        SELECT (to_regclass('public.org_financial_gates') IS NOT NULL
            AND to_regclass('public.org_financial_gate_events') IS NOT NULL) AS ok`),
    );
    ok = rows[0]?.ok === true;
  } catch {
    ok = false;
  }
  availability = { value: ok, checkedAt: now };
  return ok;
}

/** Current gates of exactly this organization. Never throws; fails closed. */
export async function loadOrgFinancialGates(orgId: string): Promise<OrgFinancialGates> {
  if (!orgId) return defaultFinancialGates("", "unavailable");
  if (!(await financialGatesStorageAvailable())) return defaultFinancialGates(orgId, "unavailable");
  try {
    const rows = rowsOf<{
      org_id: string;
      checkout_inclusive_vat_ready: boolean;
      cloud_pos_refund_ready: boolean;
      revision: number;
      updated_at: unknown;
    }>(
      await exec(sql`
        SELECT org_id, checkout_inclusive_vat_ready, cloud_pos_refund_ready, revision, updated_at
        FROM org_financial_gates WHERE org_id = ${orgId} LIMIT 1`),
    );
    const row = rows[0];
    if (!row) return defaultFinancialGates(orgId, "default");
    if (String(row.org_id) !== orgId) return defaultFinancialGates(orgId, "unavailable");
    return {
      orgId,
      checkoutInclusiveVatReady: row.checkout_inclusive_vat_ready === true,
      cloudPosRefundReady: row.cloud_pos_refund_ready === true,
      revision: Number(row.revision) || 0,
      updatedAt: iso(row.updated_at),
      source: "server",
    };
  } catch {
    return defaultFinancialGates(orgId, "unavailable");
  }
}

export async function listOrgFinancialGateEvents(orgId: string): Promise<OrgFinancialGateEvent[]> {
  if (!(await financialGatesStorageAvailable())) return [];
  const rows = rowsOf<Record<string, unknown>>(
    await exec(sql`
      SELECT revision, checkout_inclusive_vat_ready, cloud_pos_refund_ready,
             previous_checkout_inclusive_vat_ready, previous_cloud_pos_refund_ready,
             change_reason, updated_by_admin_user_id, updated_at
      FROM org_financial_gate_events WHERE org_id = ${orgId}
      ORDER BY revision DESC LIMIT 100`),
  );
  return rows.map((r) => ({
    revision: Number(r.revision),
    checkoutInclusiveVatReady: r.checkout_inclusive_vat_ready === true,
    cloudPosRefundReady: r.cloud_pos_refund_ready === true,
    previousCheckoutInclusiveVatReady: r.previous_checkout_inclusive_vat_ready === true,
    previousCloudPosRefundReady: r.previous_cloud_pos_refund_ready === true,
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
  reason: unknown;
};

export type SaveOrgFinancialGatesResult =
  | { ok: true; gates: OrgFinancialGates }
  | { ok: false; code: "invalid_request"; message: string }
  | { ok: false; code: "org_not_found" }
  | { ok: false; code: "revision_conflict"; current: OrgFinancialGates }
  | { ok: false; code: "unavailable" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateFinancialGatesChange(input: SaveOrgFinancialGatesInput):
  | { ok: true; expectedRevision: number; checkout: boolean; refund: boolean; reason: string }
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
  return {
    ok: true,
    expectedRevision: expected,
    checkout: input.checkoutInclusiveVatReady,
    refund: input.cloudPosRefundReady,
    reason,
  };
}

/** Superadmin change; the database writes the audit event. */
export async function saveOrgFinancialGates(
  input: SaveOrgFinancialGatesInput,
): Promise<SaveOrgFinancialGatesResult> {
  const valid = validateFinancialGatesChange(input);
  if (!valid.ok) return { ok: false, code: "invalid_request", message: valid.message };
  if (!(await financialGatesStorageAvailable())) return { ok: false, code: "unavailable" };

  const org = rowsOf<{ id: string }>(await exec(sql`SELECT id FROM orgs WHERE id = ${input.orgId} LIMIT 1`));
  if (!org[0]) return { ok: false, code: "org_not_found" };

  let written: unknown[] = [];
  try {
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
  } catch {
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
    },
    revision: gates.revision,
    source: gates.source,
    issuedAt: now.toISOString(),
    maxAgeSeconds: FINANCIAL_GATE_MAX_AGE_SECONDS,
  };
}
