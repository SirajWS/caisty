/**
 * PROVIDER.PAYMENT.METHOD.SYNC.1 — audited cash/card correction of a manual
 * provider-order settlement recorded by a POS register.
 *
 * Background: the POS re-sends a provider-order payment under its
 * deterministic sync event id. Cloud answers a known financial event as a
 * duplicate and never changes a recorded payment through a replay
 * (PAYMENT.METHOD.IMMUTABILITY.1), so a later cash <-> card change on the
 * register never reached Cloud.
 *
 * Design (docs/WAVE1-G2-PAYMENT-METHOD-CORRECTION.md, POS repository):
 * - The register sends a distinct event `payment_method_correction` with its
 *   own sync event id (= correction id), the original local payment id, the
 *   previous and the new method, the amount and currency it believes were
 *   recorded, the time of the correction, a reason code and, when an employee
 *   was signed in, an employee-session attestation.
 * - Cloud applies it once, under a row lock of the payment, atomically:
 *   UPDATE pos_sale_payments SET method, updated_at (inside the 054 column
 *   grant) + one append-only audit row in license_events
 *   (type `payment_method_corrected`, same store as EMP.1e order
 *   cancellations; caisty_app holds only SELECT, INSERT there).
 * - Amount, currency, paid_at, identity and receipt linkage never change; the
 *   original method stays recoverable from the audit row.
 * - Rejected: unknown payment (retryable, it may not have synced yet),
 *   receipt-linked payments (Admin receipt correction is the audited path
 *   there), refunded / voided receipts of the order, cancelled orders,
 *   amount / currency / order mismatches, a recorded method that is neither
 *   the previous nor the new method, invalid attestations.
 * - Idempotent: the same correction id is applied at most once; a correction
 *   whose new method is already recorded changes nothing.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";
import { posOrders, posReceipts, posSalePayments } from "../db/schema/posSync.js";
import type { PosDeviceAuthContext } from "../lib/posDeviceAuth.js";
import {
  dbSaleAttributionDeps,
  normalizeAttributionName,
  type SaleAttributionDeps,
} from "./saleAttribution.js";
import type { PosSyncPaymentMethodCorrectionPayload } from "./types.js";

export const PAYMENT_METHOD_CORRECTION_EVENT_TYPE = "payment_method_correction";
export const PAYMENT_METHOD_CORRECTED_AUDIT_TYPE = "payment_method_corrected";
export const PAYMENT_METHOD_CORRECTION_PROOF_VERSION = "caisty.payment-method-correction.v1";
export const PAYMENT_METHOD_CORRECTION_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Methods a register may settle a provider order with (manual settlement). */
export const CORRECTABLE_PAYMENT_METHODS = ["cash", "card"] as const;
export type CorrectablePaymentMethod = (typeof CORRECTABLE_PAYMENT_METHODS)[number];

/** Failure codes the POS must not retry automatically (decision is final). */
export const PERMANENT_CORRECTION_FAILURE_CODES = [
  "correction_not_authorized",
  "correction_payment_mismatch",
  "correction_amount_mismatch",
  "correction_receipt_linked",
  "correction_receipt_refunded",
  "correction_order_cancelled",
  "correction_method_conflict",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/i;
const REASON_CODE_RE = /^[a-z][a-z0-9_]{0,63}$/;
const TEXT_ID_MAX = 200;

function isCorrectableMethod(value: string): value is CorrectablePaymentMethod {
  return (CORRECTABLE_PAYMENT_METHODS as readonly string[]).includes(value);
}

function normalizeMethod(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/** Shape check of a sync payload (no database access). */
export function parsePaymentMethodCorrectionPayload(
  value: unknown,
):
  | { ok: true; payload: PosSyncPaymentMethodCorrectionPayload }
  | { ok: false; message: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, message: "payload is required." };
  }
  const v = value as Record<string, unknown>;
  const localPaymentId = typeof v.localPaymentId === "string" ? v.localPaymentId.trim() : "";
  const localOrderId = typeof v.localOrderId === "string" ? v.localOrderId.trim() : "";
  const previousMethod = normalizeMethod(v.previousMethod);
  const newMethod = normalizeMethod(v.newMethod);
  const correctedAt = typeof v.correctedAt === "string" ? v.correctedAt.trim() : "";
  const reasonCode = typeof v.reasonCode === "string" ? v.reasonCode.trim() : "";

  if (!localPaymentId || localPaymentId.length > TEXT_ID_MAX) {
    return { ok: false, message: "localPaymentId is required for payment method corrections." };
  }
  if (!localOrderId || localOrderId.length > TEXT_ID_MAX) {
    return { ok: false, message: "localOrderId is required for payment method corrections." };
  }
  if (!isCorrectableMethod(previousMethod) || !isCorrectableMethod(newMethod)) {
    return { ok: false, message: "previousMethod and newMethod must be cash or card." };
  }
  if (previousMethod === newMethod) {
    return { ok: false, message: "newMethod must differ from previousMethod." };
  }
  if (typeof v.amountCents !== "number" || !Number.isInteger(v.amountCents)) {
    return { ok: false, message: "amountCents must be an integer." };
  }
  if (!correctedAt || !Number.isFinite(Date.parse(correctedAt))) {
    return { ok: false, message: "correctedAt must be a valid ISO timestamp." };
  }
  if (!REASON_CODE_RE.test(reasonCode)) {
    return { ok: false, message: "reasonCode is required (lower-case code)." };
  }

  let correctedBy: PosSyncPaymentMethodCorrectionPayload["correctedBy"];
  if (v.correctedBy != null) {
    const c = v.correctedBy as Record<string, unknown>;
    const sessionId = typeof c?.sessionId === "string" ? c.sessionId.trim() : "";
    const proof = typeof c?.proof === "string" ? c.proof.trim().toLowerCase() : "";
    if (!UUID_RE.test(sessionId) || !HEX64_RE.test(proof)) {
      return { ok: false, message: "correctedBy must carry a sessionId and proof." };
    }
    correctedBy = { sessionId, proof };
  }

  return {
    ok: true,
    payload: {
      localPaymentId,
      localOrderId,
      previousMethod,
      newMethod,
      amountCents: v.amountCents,
      currency: typeof v.currency === "string" ? v.currency.trim().toUpperCase() : undefined,
      correctedAt,
      reasonCode,
      ...(correctedBy ? { correctedBy } : {}),
    },
  };
}

export function paymentMethodCorrectionProofMessage(input: {
  sessionId: string;
  correctionId: string;
  localPaymentId: string;
  previousMethod: string;
  newMethod: string;
  correctedAt: string;
}): string {
  return [
    PAYMENT_METHOD_CORRECTION_PROOF_VERSION,
    input.sessionId,
    input.correctionId,
    input.localPaymentId,
    input.previousMethod,
    input.newMethod,
    input.correctedAt,
  ].join("|");
}

export type CorrectionActor =
  | { actorType: "employee"; employeeId: string; displayName: string; sessionId: string }
  | { actorType: "device"; deviceId: string };

export type CorrectionActorResult =
  | { ok: true; actor: CorrectionActor }
  | { ok: false; reason: string };

/**
 * Who corrected: a verified employee session of this device (same proof
 * scheme as EMP.1e / EMP.SALES.1), or — without attestation — the
 * authenticated device itself (the trust level of the original payment).
 * An attestation that does not verify is refused, never downgraded.
 */
export async function verifyCorrectionActor(
  input: {
    auth: Pick<PosDeviceAuthContext, "orgId" | "deviceId">;
    correctionId: string;
    payload: PosSyncPaymentMethodCorrectionPayload;
    now?: Date;
  },
  deps: Pick<SaleAttributionDeps, "findSession" | "findEmployee"> = dbSaleAttributionDeps,
): Promise<CorrectionActorResult> {
  const attestation = input.payload.correctedBy;
  if (!attestation) {
    return { ok: true, actor: { actorType: "device", deviceId: input.auth.deviceId } };
  }

  const session = await deps.findSession(attestation.sessionId);
  if (!session || session.orgId !== input.auth.orgId || session.deviceId !== input.auth.deviceId) {
    return { ok: false, reason: "session_not_for_device" };
  }

  const expected = createHmac("sha256", session.tokenHash)
    .update(
      paymentMethodCorrectionProofMessage({
        sessionId: attestation.sessionId,
        correctionId: input.correctionId,
        localPaymentId: input.payload.localPaymentId,
        previousMethod: input.payload.previousMethod,
        newMethod: input.payload.newMethod,
        correctedAt: input.payload.correctedAt,
      }),
      "utf8",
    )
    .digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(attestation.proof, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, reason: "invalid_proof" };
  }

  const correctedMs = Date.parse(input.payload.correctedAt);
  const nowMs = (input.now ?? new Date()).getTime();
  const endMs = Math.min(
    session.expiresAt.getTime(),
    session.revokedAt ? session.revokedAt.getTime() : Number.POSITIVE_INFINITY,
  );
  if (
    correctedMs < session.issuedAt.getTime() - PAYMENT_METHOD_CORRECTION_CLOCK_SKEW_MS ||
    correctedMs >= endMs ||
    correctedMs > nowMs + PAYMENT_METHOD_CORRECTION_CLOCK_SKEW_MS
  ) {
    return { ok: false, reason: "outside_session" };
  }

  const employee = await deps.findEmployee(session.employeeId);
  if (!employee || employee.orgId !== input.auth.orgId) {
    return { ok: false, reason: "employee_not_in_org" };
  }
  if (employee.deactivatedAt && correctedMs >= employee.deactivatedAt.getTime()) {
    return { ok: false, reason: "employee_deactivated" };
  }

  return {
    ok: true,
    actor: {
      actorType: "employee",
      employeeId: employee.id,
      displayName: normalizeAttributionName(employee.displayName),
      sessionId: session.id,
    },
  };
}

/** State read under the payment row lock. */
export type CorrectionState = {
  payment: {
    id: string;
    localOrderId: string | null;
    localReceiptId: string | null;
    method: string;
    amountCents: number;
    currency: string;
  } | null;
  alreadyRecorded: boolean;
  orderCancelled: boolean;
  receiptRefundedOrVoided: boolean;
};

export type CorrectionDecision =
  | { kind: "apply"; previousMethodRaw: string }
  | { kind: "duplicate"; reason: "already_recorded" | "already_in_effect" }
  | { kind: "failed"; code: string; error: string };

const RECEIPT_CLOSED_STATUSES = ["refunded", "partial_refund", "voided"];

/** Pure decision: what to do with a correction given the locked state. */
export function decidePaymentMethodCorrection(
  payload: PosSyncPaymentMethodCorrectionPayload,
  currency: string,
  state: CorrectionState,
): CorrectionDecision {
  if (state.alreadyRecorded) return { kind: "duplicate", reason: "already_recorded" };
  const payment = state.payment;
  if (!payment) {
    return {
      kind: "failed",
      code: "payment_not_found",
      error: `Payment ${payload.localPaymentId} was not found for this device.`,
    };
  }
  if ((payment.localOrderId ?? "") !== payload.localOrderId) {
    return {
      kind: "failed",
      code: "correction_payment_mismatch",
      error: "The payment does not belong to this order.",
    };
  }
  if (payment.localReceiptId) {
    return {
      kind: "failed",
      code: "correction_receipt_linked",
      error: "Receipt payments are corrected through the audited receipt payment change.",
    };
  }
  if (payment.amountCents !== payload.amountCents || payment.currency !== currency) {
    return {
      kind: "failed",
      code: "correction_amount_mismatch",
      error: "The correction does not match the recorded amount or currency.",
    };
  }
  if (state.receiptRefundedOrVoided) {
    return {
      kind: "failed",
      code: "correction_receipt_refunded",
      error: "Refunded or voided sales cannot change payment method.",
    };
  }
  if (state.orderCancelled) {
    return {
      kind: "failed",
      code: "correction_order_cancelled",
      error: "Cancelled orders cannot change payment method.",
    };
  }
  const current = normalizeMethod(payment.method);
  if (current === payload.newMethod) {
    return { kind: "duplicate", reason: "already_in_effect" };
  }
  if (current !== payload.previousMethod) {
    return {
      kind: "failed",
      code: "correction_method_conflict",
      error: `The recorded method (${current || "unknown"}) is not ${payload.previousMethod}.`,
    };
  }
  return { kind: "apply", previousMethodRaw: payment.method };
}

export type PaymentMethodCorrectionOutcome =
  | { status: "accepted" | "duplicate" }
  | { status: "failed"; code: string; error: string };

/**
 * Apply a validated correction: row lock, decision, method update and audit
 * row in one transaction. `currency` is the business currency already checked
 * against the payload by the caller.
 */
export async function applyPaymentMethodCorrection(input: {
  auth: PosDeviceAuthContext;
  correctionId: string;
  payload: PosSyncPaymentMethodCorrectionPayload;
  currency: string;
  batchId: string;
  actor: CorrectionActor;
}): Promise<PaymentMethodCorrectionOutcome> {
  const { auth, payload, correctionId } = input;
  return db.transaction(async (tx) => {
    const [payment] = await tx
      .select({
        id: posSalePayments.id,
        localOrderId: posSalePayments.localOrderId,
        localReceiptId: posSalePayments.localReceiptId,
        method: posSalePayments.method,
        amountCents: posSalePayments.amountCents,
        currency: posSalePayments.currency,
        paidAt: posSalePayments.paidAt,
      })
      .from(posSalePayments)
      .where(
        and(
          eq(posSalePayments.orgId, auth.orgId),
          eq(posSalePayments.deviceId, auth.deviceId),
          eq(posSalePayments.localPaymentId, payload.localPaymentId),
        ),
      )
      .limit(1)
      .for("update");

    // Every correction of this payment holds the same row lock, so the check
    // below and the audit insert are serialized per payment.
    const [recorded] = payment
      ? await tx
          .select({ id: licenseEvents.id })
          .from(licenseEvents)
          .where(
            and(
              eq(licenseEvents.orgId, auth.orgId),
              eq(licenseEvents.type, PAYMENT_METHOD_CORRECTED_AUDIT_TYPE),
              sql`${licenseEvents.metadata} ->> 'correctionId' = ${correctionId}`,
            ),
          )
          .limit(1)
      : [];

    const [order] = payment
      ? await tx
          .select({ status: posOrders.status })
          .from(posOrders)
          .where(
            and(
              eq(posOrders.orgId, auth.orgId),
              eq(posOrders.deviceId, auth.deviceId),
              eq(posOrders.localOrderId, payload.localOrderId),
            ),
          )
          .limit(1)
      : [];

    const [closedReceipt] = payment
      ? await tx
          .select({ id: posReceipts.id })
          .from(posReceipts)
          .where(
            and(
              eq(posReceipts.orgId, auth.orgId),
              eq(posReceipts.deviceId, auth.deviceId),
              eq(posReceipts.localOrderId, payload.localOrderId),
              inArray(posReceipts.status, RECEIPT_CLOSED_STATUSES),
            ),
          )
          .limit(1)
      : [];

    const orderStatus = normalizeMethod(order?.status);
    const decision = decidePaymentMethodCorrection(payload, input.currency, {
      payment: payment ?? null,
      alreadyRecorded: Boolean(recorded),
      orderCancelled: orderStatus === "cancelled" || orderStatus === "canceled",
      receiptRefundedOrVoided: Boolean(closedReceipt),
    });

    if (decision.kind === "failed") {
      return { status: "failed" as const, code: decision.code, error: decision.error };
    }
    if (decision.kind === "duplicate" || !payment) {
      return { status: "duplicate" as const };
    }

    await tx
      .update(posSalePayments)
      .set({ method: payload.newMethod, updatedAt: new Date() })
      .where(eq(posSalePayments.id, payment.id));

    const actor = input.actor;
    await tx.insert(licenseEvents).values({
      orgId: auth.orgId,
      licenseId: auth.licenseId,
      type: PAYMENT_METHOD_CORRECTED_AUDIT_TYPE,
      metadata: {
        correctionId,
        source: "pos_sync",
        paymentId: payment.id,
        localPaymentId: payload.localPaymentId,
        localOrderId: payload.localOrderId,
        deviceId: auth.deviceId,
        previousMethod: payload.previousMethod,
        previousMethodRaw: decision.previousMethodRaw,
        newMethod: payload.newMethod,
        amountCents: payment.amountCents,
        currency: payment.currency,
        paidAt: payment.paidAt instanceof Date ? payment.paidAt.toISOString() : payment.paidAt,
        correctedAt: payload.correctedAt,
        reasonCode: payload.reasonCode,
        syncBatchId: input.batchId,
        actorType: actor.actorType,
        actorId: actor.actorType === "employee" ? actor.employeeId : actor.deviceId,
        ...(actor.actorType === "employee"
          ? { actorName: actor.displayName, sessionId: actor.sessionId }
          : {}),
      },
    });

    return { status: "accepted" as const };
  });
}
