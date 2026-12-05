/**
 * EMP.1e — server-side authorization of synced unpaid-order cancellations.
 *
 * A POS cancellation is accepted only with an attestation proving that a
 * Cloud employee session of THIS device was used to cancel the order:
 *
 *   proof = HMAC-SHA256(key = sha256hex(session bearer), message)
 *   message = "caisty.order-cancel.v1|<sessionId>|<localOrderId>|<cancelledAt>"
 *
 * Cloud stores sha256hex(bearer) as employee_sessions.token_hash, so it can
 * verify the proof without the POS ever sending the bearer token, and the POS
 * can compute it offline. The employee identity comes from the Cloud session
 * row, never from a client-supplied employee id. The employee must still be
 * active in this organization and hold `orders.cancel_unpaid`.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import {
  employeePermissionOverrides,
  employeeSessions,
  employees,
} from "../db/schema/employees.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";
import {
  resolveEmployeePermission,
  type EmployeePermissionOverrideInput,
} from "../lib/employees/employeePermissions.js";
import type { PosDeviceAuthContext } from "../lib/posDeviceAuth.js";

export const ORDER_CANCEL_PROOF_VERSION = "caisty.order-cancel.v1";
export const ORDER_CANCEL_PERMISSION = "orders.cancel_unpaid";
/** Allowed clock difference between POS and Cloud. */
export const ORDER_CANCEL_CLOCK_SKEW_MS = 5 * 60 * 1000;

export type OrderCancelAttestation = {
  sessionId: string;
  cancelledAt: string;
  proof: string;
};

/** EMP.1e.FIX.1 — executor for the audit insert (the order update's transaction). */
export type OrderCancelDbExecutor = Pick<typeof db, "insert">;

export type OrderCancelDeps = {
  findSession: (sessionId: string) => Promise<{
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    issuedAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
    tokenHash: string;
  } | null>;
  findEmployee: (employeeId: string) => Promise<{
    id: string;
    orgId: string;
    role: string;
    status: string;
  } | null>;
  listOverrides: (employeeId: string) => Promise<EmployeePermissionOverrideInput[]>;
  recordCancellation: (input: {
    orgId: string;
    licenseId: string;
    deviceId: string;
    /** EMP.1e.FIX.2 — register that owns the order (may differ from the acting device). */
    orderDeviceId?: string;
    localOrderId: string;
    employeeId: string;
    sessionId: string;
    cancelledAt: string;
  }, executor?: OrderCancelDbExecutor) => Promise<void>;
};

export type OrderCancelAuthorization =
  | { ok: true; employeeId: string; sessionId: string; cancelledAt: string }
  | { ok: false; code: "CANCEL_AUTHORIZATION_REQUIRED" | "CANCEL_NOT_AUTHORIZED"; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/i;

export function orderCancelProofMessage(input: {
  sessionId: string;
  localOrderId: string;
  cancelledAt: string;
}): string {
  return [ORDER_CANCEL_PROOF_VERSION, input.sessionId, input.localOrderId, input.cancelledAt].join("|");
}

export function computeOrderCancelProof(tokenHash: string, message: string): string {
  return createHmac("sha256", tokenHash).update(message, "utf8").digest("hex");
}

/** Shape check used by sync validation (no secrets). */
export function parseOrderCancelAttestation(value: unknown): OrderCancelAttestation | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const sessionId = typeof v.sessionId === "string" ? v.sessionId.trim() : "";
  const cancelledAt = typeof v.cancelledAt === "string" ? v.cancelledAt.trim() : "";
  const proof = typeof v.proof === "string" ? v.proof.trim().toLowerCase() : "";
  if (!UUID_RE.test(sessionId) || !HEX64_RE.test(proof)) return null;
  if (!cancelledAt || !Number.isFinite(Date.parse(cancelledAt))) return null;
  return { sessionId, cancelledAt, proof };
}

function denied(error: string): OrderCancelAuthorization {
  return { ok: false, code: "CANCEL_NOT_AUTHORIZED", error };
}

export async function authorizeOrderCancellation(
  input: {
    auth: PosDeviceAuthContext;
    localOrderId: string;
    attestation: OrderCancelAttestation | null | undefined;
    now?: Date;
  },
  deps: OrderCancelDeps = dbOrderCancelDeps,
): Promise<OrderCancelAuthorization> {
  const attestation = input.attestation;
  if (!attestation) {
    return {
      ok: false,
      code: "CANCEL_AUTHORIZATION_REQUIRED",
      error: "Order cancellation requires an authorized employee.",
    };
  }

  const session = await deps.findSession(attestation.sessionId);
  if (
    !session ||
    session.orgId !== input.auth.orgId ||
    session.deviceId !== input.auth.deviceId
  ) {
    return denied("Cancellation session is not valid for this device.");
  }

  const expected = computeOrderCancelProof(
    session.tokenHash,
    orderCancelProofMessage({
      sessionId: attestation.sessionId,
      localOrderId: input.localOrderId,
      cancelledAt: attestation.cancelledAt,
    }),
  );
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(attestation.proof, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return denied("Cancellation proof is invalid.");
  }

  // The session must have been valid when the order was cancelled (offline
  // cancellations may sync after the session ended).
  const cancelledMs = Date.parse(attestation.cancelledAt);
  const nowMs = (input.now ?? new Date()).getTime();
  const endMs = Math.min(
    session.expiresAt.getTime(),
    session.revokedAt ? session.revokedAt.getTime() : Number.POSITIVE_INFINITY,
  );
  if (
    cancelledMs < session.issuedAt.getTime() - ORDER_CANCEL_CLOCK_SKEW_MS ||
    cancelledMs > endMs + ORDER_CANCEL_CLOCK_SKEW_MS ||
    cancelledMs > nowMs + ORDER_CANCEL_CLOCK_SKEW_MS
  ) {
    return denied("Cancellation time is outside the employee session.");
  }

  const employee = await deps.findEmployee(session.employeeId);
  if (!employee) return denied("Cancelling employee is unknown.");
  const overrides = await deps.listOverrides(employee.id);
  const permission = resolveEmployeePermission({
    orgId: input.auth.orgId,
    employeeOrgId: employee.orgId,
    role: employee.role,
    status: employee.status,
    permission: ORDER_CANCEL_PERMISSION,
    overrides,
  });
  if (!permission.allowed) {
    return denied("This employee may not cancel orders.");
  }

  return {
    ok: true,
    employeeId: employee.id,
    sessionId: session.id,
    cancelledAt: attestation.cancelledAt,
  };
}

export const dbOrderCancelDeps: OrderCancelDeps = {
  async findSession(sessionId) {
    const [row] = await db
      .select({
        id: employeeSessions.id,
        orgId: employeeSessions.orgId,
        employeeId: employeeSessions.employeeId,
        deviceId: employeeSessions.deviceId,
        issuedAt: employeeSessions.issuedAt,
        expiresAt: employeeSessions.expiresAt,
        revokedAt: employeeSessions.revokedAt,
        tokenHash: employeeSessions.tokenHash,
      })
      .from(employeeSessions)
      .where(eq(employeeSessions.id, sessionId))
      .limit(1);
    return row ?? null;
  },
  async findEmployee(employeeId) {
    const [row] = await db
      .select({
        id: employees.id,
        orgId: employees.orgId,
        role: employees.role,
        status: employees.status,
      })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    return row ?? null;
  },
  async listOverrides(employeeId) {
    return db
      .select({
        permission: employeePermissionOverrides.permission,
        effect: employeePermissionOverrides.effect,
      })
      .from(employeePermissionOverrides)
      .where(eq(employeePermissionOverrides.employeeId, employeeId));
  },
  async recordCancellation(input, executor) {
    await (executor ?? db).insert(licenseEvents).values({
      orgId: input.orgId,
      licenseId: input.licenseId,
      type: "order_cancelled",
      metadata: {
        deviceId: input.deviceId,
        orderDeviceId: input.orderDeviceId ?? input.deviceId,
        localOrderId: input.localOrderId,
        actorType: "employee",
        actorId: input.employeeId,
        sessionId: input.sessionId,
        cancelledAt: input.cancelledAt,
        permission: ORDER_CANCEL_PERMISSION,
      },
    });
  },
};
