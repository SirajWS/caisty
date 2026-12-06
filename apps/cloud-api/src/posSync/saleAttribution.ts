/**
 * EMP.SALES.1 — server-verified employee attribution for synced POS sales.
 *
 * The POS signs every completed sale with the employee session that was
 * signed in at checkout (same scheme as EMP.1e order cancellations):
 *
 *   proof   = HMAC-SHA256(key = sha256hex(session bearer), message)
 *   message = "caisty.sale-attribution.v1|<sessionId>|<localReceiptId>|<soldAt>|<displayName>"
 *
 * Cloud stores sha256hex(bearer) as employee_sessions.token_hash, so it can
 * verify the proof without the POS ever sending or storing the bearer token,
 * and the POS can sign offline. The employee id comes from the Cloud session
 * row, never from the client. The sale must have happened on the session's
 * own device and organization, inside the session's lifetime.
 *
 * Attribution records who sold at the time of the sale, so it deliberately
 * does NOT depend on the employee still being active or holding a permission
 * when the sale syncs (offline sales may sync after a deactivation), but a sale
 * dated after the session ended or the employee was deactivated is refused.
 *
 * Limitation: soldAt is the POS clock. A device holding a still-unexpired
 * session token could back-date a sale into that session's lifetime; the
 * bearer lives only in the POS tab's sessionStorage and is removed at logout. A sale
 * whose attribution cannot be verified is still accepted (its money is real),
 * but stays explicitly unattributed: nothing is guessed.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { employeeSessions, employees } from "../db/schema/employees.js";
import {
  normalizeAttributionName,
  verifySessionNameProof,
} from "../lib/employees/employeeSessionNameProof.js";
import type { PosDeviceAuthContext } from "../lib/posDeviceAuth.js";

export { normalizeAttributionName };

export const SALE_ATTRIBUTION_PROOF_VERSION = "caisty.sale-attribution.v1";
/** Allowed clock difference between POS and Cloud. */
export const SALE_ATTRIBUTION_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const SALE_ATTRIBUTION_SOURCE = "employee_session_proof";

export type SaleAttestation = {
  sessionId: string;
  displayName: string;
  proof: string;
  /** Cloud-issued proof of the session's display name (see employeeSessionNameProof.ts). */
  nameProof?: string;
};

export type SaleAttributionDeps = {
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
    displayName: string;
    deactivatedAt: Date | null;
  } | null>;
  verifyNameProof?: (input: {
    sessionId: string;
    employeeId: string;
    displayName: string;
    proof: unknown;
  }) => boolean;
};

/**
 * Where the recorded seller name comes from:
 * - session_issued: the name Cloud issued with the session (verified nameProof);
 * - cloud_at_sync: no valid nameProof, so Cloud's own current employee name.
 * A name chosen by the device is never recorded.
 */
export type SaleAttributionNameSource = "session_issued" | "cloud_at_sync";

export type VerifiedSaleAttribution = {
  employeeId: string;
  /** Seller name recorded once and never rewritten (snapshot). */
  displayName: string;
  nameSource: SaleAttributionNameSource;
  sessionId: string;
};

export type SaleAttributionResult =
  | { status: "verified"; attribution: VerifiedSaleAttribution }
  | { status: "absent" }
  | { status: "rejected"; reason: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/i;

export function saleAttributionProofMessage(input: {
  sessionId: string;
  localReceiptId: string;
  soldAt: string;
  displayName: string;
}): string {
  return [
    SALE_ATTRIBUTION_PROOF_VERSION,
    input.sessionId,
    input.localReceiptId,
    input.soldAt,
    input.displayName,
  ].join("|");
}

export function computeSaleAttributionProof(tokenHash: string, message: string): string {
  return createHmac("sha256", tokenHash).update(message, "utf8").digest("hex");
}

/** Shape check (no secrets). Anything malformed is treated as "no attribution". */
export function parseSaleAttestation(value: unknown): SaleAttestation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const sessionId = typeof v.sessionId === "string" ? v.sessionId.trim() : "";
  const proof = typeof v.proof === "string" ? v.proof.trim().toLowerCase() : "";
  const displayName = normalizeAttributionName(v.displayName);
  if (!UUID_RE.test(sessionId) || !HEX64_RE.test(proof) || !displayName) return null;
  const nameProof = typeof v.nameProof === "string" ? v.nameProof.trim().toLowerCase() : "";
  return { sessionId, displayName, proof, ...(HEX64_RE.test(nameProof) ? { nameProof } : {}) };
}

/**
 * Deterministic id of the server-authored `created` event of a receipt, so
 * retries and concurrent duplicate syncs can never add a second seller.
 */
export function saleCreatedEventId(receiptId: string): string {
  const h = createHash("sha256").update(`caisty.sale-created.v1|${receiptId}`, "utf8").digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function verifySaleAttribution(
  input: {
    auth: Pick<PosDeviceAuthContext, "orgId" | "deviceId">;
    localReceiptId: string;
    /** soldAt exactly as sent by the POS (signed string). */
    soldAt: string;
    attestation: unknown;
    now?: Date;
  },
  deps: SaleAttributionDeps = dbSaleAttributionDeps,
): Promise<SaleAttributionResult> {
  if (input.attestation == null) return { status: "absent" };
  const attestation = parseSaleAttestation(input.attestation);
  if (!attestation) return { status: "rejected", reason: "malformed" };

  const session = await deps.findSession(attestation.sessionId);
  if (
    !session ||
    session.orgId !== input.auth.orgId ||
    session.deviceId !== input.auth.deviceId
  ) {
    return { status: "rejected", reason: "session_not_for_device" };
  }

  const expected = computeSaleAttributionProof(
    session.tokenHash,
    saleAttributionProofMessage({
      sessionId: attestation.sessionId,
      localReceiptId: input.localReceiptId,
      soldAt: input.soldAt,
      displayName: attestation.displayName,
    }),
  );
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(attestation.proof, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { status: "rejected", reason: "invalid_proof" };
  }

  // The session must have been valid when the sale happened (offline sales may
  // sync long after the session ended or the employee signed out). The start
  // tolerates POS clock drift; the end is strict: once Cloud revoked or expired
  // a session (logout, deactivation, replacement), nothing sold after that
  // instant is attributed to it, even with a drifting clock.
  const soldMs = Date.parse(input.soldAt);
  const nowMs = (input.now ?? new Date()).getTime();
  const endMs = Math.min(
    session.expiresAt.getTime(),
    session.revokedAt ? session.revokedAt.getTime() : Number.POSITIVE_INFINITY,
  );
  if (
    !Number.isFinite(soldMs) ||
    soldMs < session.issuedAt.getTime() - SALE_ATTRIBUTION_CLOCK_SKEW_MS ||
    soldMs >= endMs ||
    soldMs > nowMs + SALE_ATTRIBUTION_CLOCK_SKEW_MS
  ) {
    return { status: "rejected", reason: "outside_session" };
  }

  const employee = await deps.findEmployee(session.employeeId);
  if (!employee || employee.orgId !== input.auth.orgId) {
    return { status: "rejected", reason: "employee_not_in_org" };
  }
  // Deactivation revokes sessions; this also holds if a revocation was missed.
  if (employee.deactivatedAt && soldMs >= employee.deactivatedAt.getTime()) {
    return { status: "rejected", reason: "employee_deactivated" };
  }

  // Name integrity: a device cannot choose the name. The signed name is used
  // only when Cloud itself issued it for this session; otherwise Cloud records
  // its own current name for the verified employee.
  const verifyName = deps.verifyNameProof ?? verifySessionNameProof;
  const nameIssued =
    Boolean(attestation.nameProof) &&
    verifyName({
      sessionId: session.id,
      employeeId: employee.id,
      displayName: attestation.displayName,
      proof: attestation.nameProof,
    });
  const cloudName = normalizeAttributionName(employee.displayName);

  return {
    status: "verified",
    attribution: {
      employeeId: employee.id,
      displayName: nameIssued ? attestation.displayName : cloudName,
      nameSource: nameIssued ? "session_issued" : "cloud_at_sync",
      sessionId: session.id,
    },
  };
}

export const dbSaleAttributionDeps: SaleAttributionDeps = {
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
        displayName: employees.displayName,
        deactivatedAt: employees.deactivatedAt,
      })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    return row ?? null;
  },
};
