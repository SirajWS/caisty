/**
 * Authoritative POS/admin refund execution.
 *
 * Same-organization device policy: an active licensed POS device may refund a
 * receipt created on another device in the same organization. Cross-organization
 * access is rejected. Execution is online-only (this API).
 *
 * Cash vs card: Cloud confirmation records a financial correction. It does not
 * prove cash was handed over or that a card provider refunded the customer.
 * payoutStatus remains recorded_not_provider_confirmed.
 *
 * Admin amount-only POST /admin/receipts/:id/refund shares remaining-amount
 * protection. Historical amount-only events do not invent line quantities;
 * subsequent POS item refunds are rejected as ambiguous_previous_qty.
 *
 * Synchronization: confirmed events are append-only pos_receipt_events pulled
 * org-wide. No extra refund outbox. Lost HTTP responses recover via the same
 * idempotency key (event_id).
 */

import { and, eq, or, sql } from "drizzle-orm";
import {
  asPosQuantity,
  FINANCIAL_CALCULATION_VERSION,
  getCurrencyPrecision,
  isKnownFinancialCalculationVersion,
} from "../../../../packages/business-currency/src/index.ts";

import { db } from "../db/client.js";
import {
  posOrderLines,
  posOrders,
  posReceiptEvents,
  posReceiptOriginalLines,
  posReceipts,
  posSalePayments,
} from "../db/schema/posSync.js";
import { isCatalogUuid } from "./catalogProductValidation.js";
import {
  loadReceiptByIdentity,
  type ReceiptIdentityRow,
} from "./receiptIdentity.js";
import {
  adminAmountRefundFingerprint,
  allocateAmountOnlyTax,
  buildOriginalLineSnapshots,
  posLineRefundFingerprint,
  prepareAuthoritativeLineRefund,
  prepareLineRefund,
  remainingAuthoritativeRefundable,
  remainingRefundable,
  type AuthoritativeOriginalLine,
  type PreviousRefundRow,
} from "./posRefundCalc.js";
import {
  computeRefundedAmountCents,
  isRefundReasonCode,
  normalizePaymentMethodBucket,
  pickReceiptStatusAfterRefund,
  pickRefundEventType,
  resolveRefundReasonLabel,
  type PaymentMethodBucket,
  type RefundReasonCode,
} from "./receiptEventPayload.js";
import { RECEIPT_EVENT_TYPES } from "./receiptEventTypes.js";
import { RECEIPT_STATUS, normalizeReceiptStatus } from "./receiptStatus.js";
import { REFUND_FINANCIAL_STATUS_CONFIRMED } from "./refundReporting.js";
import type { RefundGrantPayload } from "./refundGrant.js";

const PAYOUT_STATUS = "recorded_not_provider_confirmed";

export type RefundServiceResult =
  | { ok: true; data: Record<string, unknown>; replayed?: boolean }
  | { ok: false; code: string; message: string; statusCode: number };

function invalid(code: string, message: string, statusCode = 400): RefundServiceResult {
  return { ok: false, code, message, statusCode };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "23505"
  );
}

type Tx = Pick<typeof db, "select" | "insert" | "update">;

type ReceiptRow = ReceiptIdentityRow;

function canRefundStatus(status: string | null | undefined): RefundServiceResult | null {
  const normalized = normalizeReceiptStatus(status);
  if (normalized === RECEIPT_STATUS.VOIDED) {
    return invalid("receipt_voided", "Voided receipts cannot be refunded.", 409);
  }
  if (normalized === RECEIPT_STATUS.REFUNDED) {
    return invalid(
      "receipt_fully_refunded",
      "This receipt is already fully refunded.",
      409,
    );
  }
  return null;
}

async function lockReceipt(
  tx: Tx,
  orgId: string,
  receiptId: string,
): Promise<ReceiptRow | null> {
  const [row] = await tx
    .select({
      id: posReceipts.id,
      orgId: posReceipts.orgId,
      customerId: posReceipts.customerId,
      deviceId: posReceipts.deviceId,
      localReceiptId: posReceipts.localReceiptId,
      localOrderId: posReceipts.localOrderId,
      receiptNumber: posReceipts.receiptNumber,
      netCents: posReceipts.netCents,
      taxCents: posReceipts.taxCents,
      grossCents: posReceipts.grossCents,
      currency: posReceipts.currency,
      financialCalculationVersion: posReceipts.financialCalculationVersion,
      soldAt: posReceipts.soldAt,
      status: posReceipts.status,
    })
    .from(posReceipts)
    .where(and(eq(posReceipts.id, receiptId), eq(posReceipts.orgId, orgId)))
    .limit(1)
    .for("update");
  return row ?? null;
}


async function loadEvents(tx: Tx, orgId: string, receiptId: string) {
  return tx
    .select({
      eventId: posReceiptEvents.eventId,
      eventType: posReceiptEvents.eventType,
      occurredAt: posReceiptEvents.occurredAt,
      actor: posReceiptEvents.actor,
      payload: posReceiptEvents.payload,
      deviceId: posReceiptEvents.deviceId,
    })
    .from(posReceiptEvents)
    .where(
      and(eq(posReceiptEvents.orgId, orgId), eq(posReceiptEvents.receiptId, receiptId)),
    );
}

function previousFromEvents(
  events: Array<{ eventType: string; eventId: string; payload: unknown }>,
): PreviousRefundRow[] {
  const rows: PreviousRefundRow[] = [];
  for (const event of events) {
    if (
      event.eventType !== RECEIPT_EVENT_TYPES.REFUND &&
      event.eventType !== RECEIPT_EVENT_TYPES.PARTIAL_REFUND
    ) {
      continue;
    }
    const payload =
      event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
        ? (event.payload as Record<string, unknown>)
        : {};
    rows.push({
      eventId: event.eventId,
      amountCents: payload.amountCents,
      taxCents: payload.taxCents,
      lines: Array.isArray(payload.lines) ? (payload.lines as PreviousRefundRow["lines"]) : [],
    });
  }
  return rows;
}

function mappedRefundEvents(
  events: Array<{ eventType: string; payload: unknown }>,
) {
  return events.map((event) => ({
    eventType: event.eventType,
    payload:
      event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
        ? (event.payload as Record<string, unknown>)
        : {},
  }));
}

async function loadPayments(tx: Tx, receipt: ReceiptRow) {
  return tx
    .select({
      id: posSalePayments.id,
      method: posSalePayments.method,
      amountCents: posSalePayments.amountCents,
      deviceId: posSalePayments.deviceId,
    })
    .from(posSalePayments)
    .where(
      and(
        eq(posSalePayments.orgId, receipt.orgId),
        or(
          eq(posSalePayments.localReceiptId, receipt.localReceiptId),
          receipt.localOrderId
            ? eq(posSalePayments.localOrderId, receipt.localOrderId)
            : sql`false`,
        ),
      ),
    );
}

function originalPaymentMethod(
  payments: Array<{ method: string }>,
): PaymentMethodBucket | null {
  if (payments.length === 0) return null;
  return normalizePaymentMethodBucket(payments[0].method);
}

function mixedTenderError(
  payments: Array<{ method: string }>,
): RefundServiceResult | null {
  if (payments.length <= 1) return null;
  const buckets = new Set(
    payments.map((row) => normalizePaymentMethodBucket(row.method) || row.method),
  );
  if (payments.length > 1) {
    return invalid(
      "mixed_tender_unsupported",
      "This receipt has multiple tenders and cannot be refunded safely until mixed payments are supported.",
      409,
    );
  }
  if (buckets.size > 1) {
    return invalid(
      "mixed_tender_unsupported",
      "This receipt has multiple tenders and cannot be refunded safely until mixed payments are supported.",
      409,
    );
  }
  return null;
}

async function loadOrderLines(receipt: ReceiptRow) {
  if (!receipt.localOrderId) return [];
  const orders = await db
    .select({ id: posOrders.id })
    .from(posOrders)
    .where(
      and(
        eq(posOrders.orgId, receipt.orgId),
        eq(posOrders.deviceId, receipt.deviceId),
        eq(posOrders.localOrderId, receipt.localOrderId),
      ),
    )
    .limit(1);
  const order = orders[0];
  if (!order) return [];
  const lines = await db
    .select({
      lineIndex: posOrderLines.lineIndex,
      productName: posOrderLines.productName,
      sku: posOrderLines.sku,
      quantity: posOrderLines.quantity,
      unitPriceCents: posOrderLines.unitPriceCents,
      lineTotalCents: posOrderLines.lineTotalCents,
      taxRateBps: posOrderLines.taxRateBps,
    })
    .from(posOrderLines)
    .where(eq(posOrderLines.orderId, order.id));
  return lines
    .map((line) => ({
      lineIndex: line.lineIndex,
      productName: line.productName,
      sku: line.sku,
      quantity: asPosQuantity(line.quantity),
      unitPriceCents: line.unitPriceCents,
      lineTotalCents: line.lineTotalCents,
      taxRateBps: line.taxRateBps,
    }))
    .filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);
}

function mapAuthoritativeLines(
  rows: Array<{
    id?: string;
    originalLineId: string | null;
    lineIndex: number;
    sku: string | null;
    productName: string | null;
    quantity: unknown;
    unitPriceCents: number;
    preDiscountGrossCents: number;
    itemDiscountCents: number;
    cartDiscountCents: number;
    finalGrossCents: number;
    taxCents: number;
    netCents: number;
    taxRateBps: number;
  }>,
): AuthoritativeOriginalLine[] {
  return rows
    .filter((line) => Number.isInteger(line.lineIndex))
    .map((line) => ({
      originalLineId: line.originalLineId ?? line.id ?? null,
      lineIndex: line.lineIndex,
      productName: line.productName,
      sku: line.sku,
      originalQty: asPosQuantity(line.quantity),
      unitPriceCents: line.unitPriceCents,
      preDiscountGrossCents: line.preDiscountGrossCents,
      itemDiscountCents: line.itemDiscountCents,
      cartDiscountCents: line.cartDiscountCents,
      finalGrossCents: line.finalGrossCents,
      taxCents: line.taxCents,
      netCents: line.netCents,
      taxRateBps: line.taxRateBps,
    }))
    .filter((line) => Number.isFinite(line.originalQty) && line.originalQty > 0);
}

async function loadAuthoritativeLines(tx: Tx, receipt: ReceiptRow) {
  const rows = await tx
    .select({
      id: posReceiptOriginalLines.id,
      originalLineId: posReceiptOriginalLines.originalLineId,
      lineIndex: posReceiptOriginalLines.lineIndex,
      sku: posReceiptOriginalLines.sku,
      productName: posReceiptOriginalLines.productName,
      quantity: posReceiptOriginalLines.quantity,
      unitPriceCents: posReceiptOriginalLines.unitPriceCents,
      preDiscountGrossCents: posReceiptOriginalLines.preDiscountGrossCents,
      itemDiscountCents: posReceiptOriginalLines.itemDiscountCents,
      cartDiscountCents: posReceiptOriginalLines.cartDiscountCents,
      finalGrossCents: posReceiptOriginalLines.finalGrossCents,
      taxCents: posReceiptOriginalLines.taxCents,
      netCents: posReceiptOriginalLines.netCents,
      taxRateBps: posReceiptOriginalLines.taxRateBps,
    })
    .from(posReceiptOriginalLines)
    .where(
      and(
        eq(posReceiptOriginalLines.orgId, receipt.orgId),
        eq(posReceiptOriginalLines.receiptId, receipt.id),
      ),
    );
  return mapAuthoritativeLines(rows);
}

function isInclusiveVersion(receipt: ReceiptRow) {
  return (
    isKnownFinancialCalculationVersion(receipt.financialCalculationVersion) &&
    receipt.financialCalculationVersion === FINANCIAL_CALCULATION_VERSION.INCLUSIVE
  );
}

function publicRefundResult(input: {
  receipt: ReceiptRow;
  eventId: string;
  eventType: string;
  payload: Record<string, unknown>;
  receiptStatus: string;
  replayed?: boolean;
}) {
  return {
    eventId: input.eventId,
    receiptId: input.receipt.id,
    localReceiptId: input.receipt.localReceiptId,
    localOrderId: input.receipt.localOrderId,
    receiptNumber: input.receipt.receiptNumber,
    eventType: input.eventType,
    amountCents: input.payload.amountCents,
    taxCents: input.payload.taxCents,
    netCents: input.payload.netCents,
    currency: input.receipt.currency,
    receiptStatus: input.receiptStatus,
    originalGrossCents: input.receipt.grossCents,
    originalTaxCents: input.receipt.taxCents,
    originalNetCents: input.receipt.netCents,
    originalSaleDeviceId: input.receipt.deviceId,
    refundDeviceId: input.payload.refundDeviceId,
    actor: input.payload.actorCustomerId || input.payload.adminUserId || null,
    occurredAt: input.payload.refundedAt,
    reasonCode: input.payload.reasonCode,
    reasonText: input.payload.reasonText ?? null,
    originalPaymentMethod: input.payload.originalPaymentMethod,
    refundPaymentMethod: input.payload.refundPaymentMethod,
    financialStatus: input.payload.financialStatus,
    payoutStatus: input.payload.payoutStatus,
    financialCalculationVersion: input.payload.financialCalculationVersion ?? null,
    lines: input.payload.lines || [],
    replayed: Boolean(input.replayed),
  };
}

async function findEventById(tx: Tx, eventId: string) {
  const [row] = await tx
    .select({
      receiptId: posReceiptEvents.receiptId,
      eventType: posReceiptEvents.eventType,
      payload: posReceiptEvents.payload,
      occurredAt: posReceiptEvents.occurredAt,
    })
    .from(posReceiptEvents)
    .where(eq(posReceiptEvents.eventId, eventId))
    .limit(1);
  return row ?? null;
}

function fingerprintOf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const value = (payload as Record<string, unknown>).requestFingerprint;
  return typeof value === "string" && value ? value : null;
}

export async function getPosRefundable(input: {
  orgId: string;
  deviceId: string;
  receiptId: string;
}): Promise<RefundServiceResult> {
  const resolved = await loadReceiptByIdentity(input.orgId, input.receiptId, input.deviceId);
  if (!resolved.ok) return resolved;
  const receipt = resolved.receipt;
  const precision = getCurrencyPrecision(receipt.currency);
  if (precision == null) {
    return invalid("unsupported_currency", "Receipt currency is not supported.", 409);
  }

  const events = await loadEvents(db, receipt.orgId, receipt.id);
  const previous = previousFromEvents(events);
  const refundedSoFar = computeRefundedAmountCents(mappedRefundEvents(events));
  const payments = await loadPayments(db, receipt);
  const mixed = mixedTenderError(payments);
  const statusError = canRefundStatus(receipt.status);
  const authoritativeOriginalLines = await loadAuthoritativeLines(db, receipt);
  const version2 = isInclusiveVersion(receipt);

  let remaining: {
    remainingTotalMinor: number;
    remainingTaxMinor: number;
    remainingNetMinor: number;
    ambiguousLineQty: boolean;
    fullyRefunded: boolean;
    lines: Array<{
      lineIndex: number;
      productName: string | null;
      sku: string | null;
      originalQty: number;
      unitPriceCents: number;
      afterCartCents: number;
      taxCents: number;
      refundedQty: number;
      remainingQty: number;
      remainingAmountMinor: number;
      remainingTaxMinor: number;
      remainingNetMinor: number;
      originalLineId?: string | null;
      taxRateBps?: number | null;
      refundedGrossMinor?: number;
      refundedTaxMinor?: number;
      refundedNetMinor?: number;
    }>;
  };
  let itemBasedSupported = false;
  let originalLineFinancialSource: "authoritative" | "legacy_reconstructed" | "unavailable" =
    "unavailable";
  let blockReason: string | null = null;

  if (version2) {
    const authoritative = remainingAuthoritativeRefundable({
      originalGrossCents: receipt.grossCents,
      originalTaxCents: receipt.taxCents,
      originalNetCents: receipt.netCents,
      lines: authoritativeOriginalLines,
      previous,
    });
    if (!authoritative.ok) {
      remaining = {
        remainingTotalMinor: 0,
        remainingTaxMinor: 0,
        remainingNetMinor: 0,
        ambiguousLineQty: false,
        fullyRefunded: false,
        lines: [],
      };
      blockReason = authoritative.code;
      originalLineFinancialSource =
        authoritative.code === "original_lines_unavailable" ? "unavailable" : "authoritative";
    } else {
      remaining = authoritative;
      itemBasedSupported = !authoritative.ambiguousLineQty;
      originalLineFinancialSource = "authoritative";
      if (authoritative.ambiguousLineQty) blockReason = "ambiguous_previous_qty";
    }
  } else {
    const rawLines = await loadOrderLines(receipt);
    itemBasedSupported = rawLines.length > 0;
    originalLineFinancialSource = itemBasedSupported ? "legacy_reconstructed" : "unavailable";
    const snapshots = itemBasedSupported
      ? buildOriginalLineSnapshots({
          grossCents: receipt.grossCents,
          taxCents: receipt.taxCents,
          lines: rawLines,
        })
      : [];
    remaining = remainingRefundable({
      originalGrossCents: receipt.grossCents,
      originalTaxCents: receipt.taxCents,
      lines: snapshots,
      previous,
    });
    if (remaining.ambiguousLineQty) blockReason = "ambiguous_previous_qty";
  }

  return {
    ok: true,
    data: {
      receiptId: receipt.id,
      localReceiptId: receipt.localReceiptId,
      localOrderId: receipt.localOrderId,
      receiptNumber: receipt.receiptNumber,
      originalSaleDeviceId: receipt.deviceId,
      refundExecutionDeviceId: input.deviceId,
      organizationId: receipt.orgId,
      currency: receipt.currency,
      currencyPrecision: precision,
      soldAt: receipt.soldAt.toISOString(),
      originalGrossCents: receipt.grossCents,
      originalTaxCents: receipt.taxCents,
      originalNetCents: receipt.netCents,
      financialCalculationVersion: receipt.financialCalculationVersion ?? null,
      originalLinesAuthoritative: originalLineFinancialSource === "authoritative",
      originalLineFinancialSource,
      authoritativeOriginalLines: authoritativeOriginalLines.map((line) => ({
        originalLineId: line.originalLineId,
        lineIndex: line.lineIndex,
        sku: line.sku,
        productName: line.productName,
        quantity: line.originalQty,
        unitPriceCents: line.unitPriceCents,
        preDiscountGrossCents: line.preDiscountGrossCents,
        itemDiscountCents: line.itemDiscountCents,
        cartDiscountCents: line.cartDiscountCents,
        finalGrossCents: line.finalGrossCents,
        taxCents: line.taxCents,
        netCents: line.netCents,
        taxRateBps: line.taxRateBps,
      })),
      originalPaymentMethod: originalPaymentMethod(payments),
      paymentCount: payments.length,
      mixedTenderUnsupported: Boolean(mixed),
      itemBasedRefundSupported:
        itemBasedSupported && !remaining.ambiguousLineQty && !mixed && !blockReason,
      ambiguousPreviousQty: remaining.ambiguousLineQty,
      receiptStatus: normalizeReceiptStatus(receipt.status),
      refundedAmountCents: refundedSoFar,
      remainingAmountCents: remaining.remainingTotalMinor,
      remainingTaxCents: remaining.remainingTaxMinor,
      remainingNetCents: remaining.remainingNetMinor,
      fullyRefunded: remaining.fullyRefunded || Boolean(statusError),
      refundable:
        !statusError && remaining.remainingTotalMinor > 0 && !mixed && !blockReason,
      blockReason:
        mixed?.ok === false
          ? mixed.code
          : statusError && !statusError.ok
            ? statusError.code
            : blockReason,
      previousRefunds: previous.map((row) => ({
        eventId: row.eventId,
        amountCents: row.amountCents,
        taxCents: row.taxCents,
        lines: row.lines || [],
      })),
      lines: remaining.lines.map((line) => ({
        lineIndex: line.lineIndex,
        originalLineId: "originalLineId" in line ? line.originalLineId ?? null : null,
        productName: line.productName,
        sku: line.sku,
        originalQty: line.originalQty,
        unitPriceCents: line.unitPriceCents,
        originalAmountCents: line.afterCartCents,
        originalTaxCents: line.taxCents,
        originalNetCents:
          "netCents" in line && Number.isInteger(line.netCents)
            ? line.netCents
            : Math.max(0, line.afterCartCents - line.taxCents),
        taxRateBps: "taxRateBps" in line ? line.taxRateBps ?? null : null,
        refundedQty: line.refundedQty,
        refundedAmountCents: "refundedGrossMinor" in line ? line.refundedGrossMinor ?? 0 : undefined,
        refundedTaxCents: "refundedTaxMinor" in line ? line.refundedTaxMinor ?? 0 : undefined,
        refundedNetCents: "refundedNetMinor" in line ? line.refundedNetMinor ?? 0 : undefined,
        remainingQty: line.remainingQty,
        remainingAmountCents: line.remainingAmountMinor,
        remainingTaxCents: line.remainingTaxMinor,
        remainingNetCents: line.remainingNetMinor,
      })),
    },
  };
}

/** EMP.1e — employee performing a POS refund (from the verified Cloud employee session). */
export type RefundEmployeeActor = {
  employeeId: string;
  /** Snapshot of the employee name at refund time (shown on correction documents). */
  displayName?: string | null;
  permissions: readonly string[];
};

/**
 * REFUND.POLICY.1 — a refund that exhausts the remaining refundable balance
 * (the whole receipt at once, or the rest after earlier partial refunds) needs
 * `refunds.full`; a refund that leaves a positive refundable balance needs
 * `refunds.partial`. Evaluated against the remaining balance read under the
 * receipt row lock, so successive or concurrent partial refunds cannot fully
 * refund a receipt without `refunds.full`.
 */
export function requiredRefundPermission(input: {
  amountCents: number;
  remainingTotalMinor: number;
}): "refunds.full" | "refunds.partial" {
  return input.amountCents >= input.remainingTotalMinor ? "refunds.full" : "refunds.partial";
}

export async function executePosLineRefund(input: {
  orgId: string;
  deviceId: string;
  receiptId: string;
  idempotencyKey: string;
  reasonCode: string;
  reasonText?: string | null;
  refundPaymentMethod: string;
  lines: Array<{ lineIndex?: unknown; qty?: unknown; quantity?: unknown }>;
  grant: RefundGrantPayload;
  employee: RefundEmployeeActor;
}): Promise<RefundServiceResult> {
  if (!input.employee?.employeeId) {
    return invalid("EMPLOYEE_SESSION_REQUIRED", "An employee session is required for refunds.", 401);
  }
  const eventId = input.idempotencyKey.trim();
  if (!isCatalogUuid(eventId)) {
    return invalid("invalid_idempotency_key", "idempotencyKey must be a UUID.");
  }
  if (!isRefundReasonCode(input.reasonCode)) {
    return invalid("invalid_reason", "Invalid refund reason.");
  }
  if (input.reasonCode === "other" && !input.reasonText?.trim()) {
    return invalid(
      "missing_reason_text",
      "Reason text is required when reason is Other.",
    );
  }
  const refundMethod = normalizePaymentMethodBucket(input.refundPaymentMethod);
  if (!refundMethod) {
    return invalid(
      "invalid_payment_method",
      "Refund payment method must be cash, card, voucher, or other.",
    );
  }
  if (input.grant.orgId !== input.orgId) {
    return invalid("GRANT_WRONG_ORG", "Refund authorization does not match this organization.", 403);
  }

  const selections = [];
  for (const row of input.lines || []) {
    const lineIndex = Number(row.lineIndex);
    const qty = asPosQuantity(row.qty ?? row.quantity);
    if (!Number.isInteger(lineIndex) || lineIndex < 0) {
      return invalid("invalid_lines", "Each refund line requires a valid lineIndex.");
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      return invalid("invalid_lines", "Each refund line requires a positive quantity.");
    }
    selections.push({ lineIndex, qty });
  }

  const resolved = await loadReceiptByIdentity(input.orgId, input.receiptId, input.deviceId);
  if (!resolved.ok) return resolved;
  const fingerprint = posLineRefundFingerprint({
    receiptId: resolved.receipt.id,
    reasonCode: input.reasonCode,
    refundPaymentMethod: refundMethod,
    lines: selections,
  });

  try {
    return await db.transaction(async (tx) => {
      const receipt = await lockReceipt(tx, input.orgId, resolved.receipt.id);
      if (!receipt) return invalid("receipt_not_found", "Receipt not found.", 404);
      const existing = await findEventById(tx, eventId);
      if (existing) {
        if (existing.receiptId !== receipt.id) {
          return invalid(
            "idempotency_conflict",
            "This idempotency key was already used for a different receipt.",
            409,
          );
        }
        const previousFingerprint = fingerprintOf(existing.payload);
        if (previousFingerprint && previousFingerprint !== fingerprint) {
          return invalid(
            "idempotency_conflict",
            "This idempotency key was already used with a different refund request.",
            409,
          );
        }
        return {
          ok: true as const,
          replayed: true,
          data: publicRefundResult({
            receipt,
            eventId,
            eventType: existing.eventType,
            payload:
              existing.payload && typeof existing.payload === "object"
                ? (existing.payload as Record<string, unknown>)
                : {},
            receiptStatus: normalizeReceiptStatus(receipt.status),
            replayed: true,
          }),
        };
      }

      const statusError = canRefundStatus(receipt.status);
      if (statusError) return statusError;

      const payments = await loadPayments(tx, receipt);
      const mixed = mixedTenderError(payments);
      if (mixed) return mixed;

      const events = await loadEvents(tx, receipt.orgId, receipt.id);
      const previous = previousFromEvents(events);
      let prepared: ReturnType<typeof prepareLineRefund>;
      let remainingTotalMinor: number;
      if (isInclusiveVersion(receipt)) {
        const originalLines = await loadAuthoritativeLines(tx, receipt);
        const remaining = remainingAuthoritativeRefundable({
          originalGrossCents: receipt.grossCents,
          originalTaxCents: receipt.taxCents,
          originalNetCents: receipt.netCents,
          lines: originalLines,
          previous,
        });
        if (!remaining.ok) {
          return invalid(remaining.code, remaining.message, 409);
        }
        prepared = prepareAuthoritativeLineRefund(remaining, selections);
        remainingTotalMinor = remaining.remainingTotalMinor;
      } else {
        const rawLines = await loadOrderLines(receipt);
        if (rawLines.length === 0) {
          return invalid(
            "item_refund_unsupported",
            "Item-based refunds require original order line snapshots.",
            409,
          );
        }
        const snapshots = buildOriginalLineSnapshots({
          grossCents: receipt.grossCents,
          taxCents: receipt.taxCents,
          lines: rawLines,
        });
        const remaining = remainingRefundable({
          originalGrossCents: receipt.grossCents,
          originalTaxCents: receipt.taxCents,
          lines: snapshots,
          previous,
        });
        prepared = prepareLineRefund(remaining, selections);
        remainingTotalMinor = remaining.remainingTotalMinor;
      }
      if (!prepared.ok) {
        const status =
          prepared.code === "fully_refunded" || prepared.code === "ambiguous_previous_qty"
            ? 409
            : 400;
        return invalid(prepared.code, prepared.message, status);
      }

      const refundedSoFar = computeRefundedAmountCents(mappedRefundEvents(events));
      const eventType = pickRefundEventType(prepared.amountCents, remainingTotalMinor);
      // REFUND.POLICY.1 — checked inside the transaction, after the receipt
      // row lock and against the current remaining balance; a rejection
      // returns before any refund event or receipt status is written.
      const neededPermission = requiredRefundPermission({
        amountCents: prepared.amountCents,
        remainingTotalMinor,
      });
      if (!input.employee.permissions.includes(neededPermission)) {
        return invalid(
          "PERMISSION_DENIED",
          neededPermission === "refunds.full"
            ? "This employee may not fully refund this receipt (the refund would exhaust the remaining balance)."
            : "This employee may not perform partial refunds.",
          403,
        );
      }
      const nextStatus = pickReceiptStatusAfterRefund(
        refundedSoFar + prepared.amountCents,
        receipt.grossCents,
      );
      const occurredAt = new Date();
      const payload = {
        amountCents: prepared.amountCents,
        taxCents: prepared.taxCents,
        netCents: prepared.netCents,
        currency: receipt.currency,
        reasonCode: input.reasonCode as RefundReasonCode,
        reasonLabel: resolveRefundReasonLabel(
          input.reasonCode as RefundReasonCode,
          input.reasonText,
        ),
        reasonText:
          input.reasonCode === "other" ? input.reasonText?.trim() ?? null : null,
        refundPaymentMethod: refundMethod,
        originalPaymentMethod: originalPaymentMethod(payments),
        originalSaleDeviceId: receipt.deviceId,
        refundDeviceId: input.deviceId,
        actorCustomerId: input.grant.customerId,
        actorEmployeeId: input.employee.employeeId,
        actorEmployeeName: input.employee.displayName?.trim() || null,
        refundPermission: neededPermission,
        localOrderId: receipt.localOrderId,
        originalSoldAt: receipt.soldAt.toISOString(),
        refundedAt: occurredAt.toISOString(),
        financialStatus: REFUND_FINANCIAL_STATUS_CONFIRMED,
        payoutStatus: PAYOUT_STATUS,
        recordingMode:
          refundMethod === "cash" ? "cash_handover_recorded" : "card_recorded_not_provider",
        source: "pos",
        requestFingerprint: fingerprint,
        idempotencyKey: eventId,
        financialCalculationVersion: isKnownFinancialCalculationVersion(
          receipt.financialCalculationVersion,
        )
          ? receipt.financialCalculationVersion
          : null,
        lines: prepared.lines,
        exhaustsRemaining: prepared.full,
        receiptFullyRefundedAfter: nextStatus === RECEIPT_STATUS.REFUNDED,
      };

      await tx.insert(posReceiptEvents).values({
        orgId: receipt.orgId,
        customerId: receipt.customerId,
        deviceId: input.deviceId,
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber,
        eventId,
        eventType,
        occurredAt,
        actor: `portal:${input.grant.customerId}`,
        payload,
        schemaVersion: 1,
        syncBatchId: null,
      });

      await tx
        .update(posReceipts)
        .set({
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(posReceipts.id, receipt.id));

      return {
        ok: true as const,
        data: publicRefundResult({
          receipt,
          eventId,
          eventType,
          payload,
          receiptStatus: nextStatus,
        }),
      };
    });
  } catch (err: unknown) {
    if (isUniqueViolation(err)) {
      const raced = await db.transaction(async (tx) => findEventById(tx, eventId));
      if (raced) {
        const resolvedReceipt = await loadReceiptByIdentity(
          input.orgId,
          raced.receiptId,
          input.deviceId,
        );
        if (!resolvedReceipt.ok) return resolvedReceipt;
        const previousFingerprint = fingerprintOf(raced.payload);
        if (previousFingerprint && previousFingerprint !== fingerprint) {
          return invalid(
            "idempotency_conflict",
            "This idempotency key was already used with a different refund request.",
            409,
          );
        }
        return {
          ok: true,
          replayed: true,
          data: publicRefundResult({
            receipt: resolvedReceipt.receipt,
            eventId,
            eventType: raced.eventType,
            payload:
              raced.payload && typeof raced.payload === "object"
                ? (raced.payload as Record<string, unknown>)
                : {},
            receiptStatus: normalizeReceiptStatus(resolvedReceipt.receipt.status),
            replayed: true,
          }),
        };
      }
    }
    throw err;
  }
}

export async function executeAdminAmountRefund(input: {
  receiptId: string;
  amountCents: number;
  reasonCode: RefundReasonCode;
  reasonText?: string | null;
  refundPaymentMethod: string;
  internalNote?: string | null;
  idempotencyKey: string;
  adminUserId: string;
  adminEmail?: string | null;
}): Promise<RefundServiceResult> {
  const eventId = input.idempotencyKey.trim();
  if (!isCatalogUuid(eventId)) {
    return invalid("invalid_idempotency_key", "idempotencyKey must be a UUID.");
  }
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    return invalid("invalid_amount", "Refund amount must be a positive integer.");
  }
  if (!isRefundReasonCode(input.reasonCode)) {
    return invalid("invalid_reason", "Invalid refund reason.");
  }
  if (input.reasonCode === "other" && !input.reasonText?.trim()) {
    return invalid(
      "missing_reason_text",
      "Reason text is required when reason is Other.",
    );
  }
  const refundMethod = normalizePaymentMethodBucket(input.refundPaymentMethod);
  if (!refundMethod) {
    return invalid(
      "invalid_payment_method",
      "Refund payment method must be cash, card, voucher, or other.",
    );
  }

  const [unlocked] = await db
    .select({
      id: posReceipts.id,
      orgId: posReceipts.orgId,
    })
    .from(posReceipts)
    .where(eq(posReceipts.id, input.receiptId))
    .limit(1);
  if (!unlocked) return invalid("receipt_not_found", "Receipt not found.", 404);

  const fingerprint = adminAmountRefundFingerprint({
    receiptId: unlocked.id,
    amountCents: input.amountCents,
    reasonCode: input.reasonCode,
    refundPaymentMethod: refundMethod,
  });

  try {
    return await db.transaction(async (tx) => {
      const receipt = await lockReceipt(tx, unlocked.orgId, unlocked.id);
      if (!receipt) return invalid("receipt_not_found", "Receipt not found.", 404);
      const existing = await findEventById(tx, eventId);
      if (existing) {
        if (existing.receiptId !== receipt.id) {
          return invalid(
            "idempotency_conflict",
            "This idempotency key was already used for a different receipt.",
            409,
          );
        }
        const previousFingerprint = fingerprintOf(existing.payload);
        if (previousFingerprint && previousFingerprint !== fingerprint) {
          return invalid(
            "idempotency_conflict",
            "This idempotency key was already used with a different refund request.",
            409,
          );
        }
        return {
          ok: true as const,
          replayed: true,
          data: {
            receiptId: receipt.id,
            eventId,
          },
        };
      }

      // REFUND.CONCURRENCY.1: capability first, then state. The calculation
      // version is fixed at ingest, so a version 2 receipt always answers
      // version2_amount_only_unsupported — independent of whether a concurrent
      // POS refund committed before this transaction obtained the row lock.
      // (Checking the status first made the rejection reason timing-dependent;
      // the financial outcome was the same — rejected, nothing written.)
      if (isInclusiveVersion(receipt)) {
        return invalid(
          "version2_amount_only_unsupported",
          "Amount-only corrections cannot be assigned to version 2 original lines.",
          409,
        );
      }
      const statusError = canRefundStatus(receipt.status);
      if (statusError) return statusError;

      const events = await loadEvents(tx, receipt.orgId, receipt.id);
      const previous = previousFromEvents(events);
      const remaining = remainingRefundable({
        originalGrossCents: receipt.grossCents,
        originalTaxCents: receipt.taxCents,
        lines: [],
        previous,
      });
      if (remaining.remainingTotalMinor <= 0) {
        return invalid(
          "receipt_fully_refunded",
          "No refundable amount remains on this receipt.",
          409,
        );
      }
      if (input.amountCents > remaining.remainingTotalMinor) {
        return invalid(
          "refund_exceeds_remaining",
          `Refund amount exceeds remaining refundable amount (${remaining.remainingTotalMinor} minor units).`,
        );
      }

      const taxCents = allocateAmountOnlyTax(
        input.amountCents,
        remaining.remainingTotalMinor,
        remaining.remainingTaxMinor,
      );
      const refundedSoFar = computeRefundedAmountCents(mappedRefundEvents(events));
      const eventType = pickRefundEventType(input.amountCents, remaining.remainingTotalMinor);
      const nextStatus = pickReceiptStatusAfterRefund(
        refundedSoFar + input.amountCents,
        receipt.grossCents,
      );
      const occurredAt = new Date();
      const actor = input.adminEmail?.trim() || `admin:${input.adminUserId}`;
      const payload = {
        amountCents: input.amountCents,
        taxCents,
        netCents: Math.max(0, input.amountCents - taxCents),
        currency: receipt.currency,
        reasonCode: input.reasonCode,
        reasonLabel: resolveRefundReasonLabel(input.reasonCode, input.reasonText),
        reasonText:
          input.reasonCode === "other" ? input.reasonText?.trim() ?? null : null,
        refundPaymentMethod: refundMethod,
        internalNote: input.internalNote?.trim() || null,
        adminUserId: input.adminUserId,
        originalSaleDeviceId: receipt.deviceId,
        refundDeviceId: receipt.deviceId,
        originalSoldAt: receipt.soldAt.toISOString(),
        refundedAt: occurredAt.toISOString(),
        financialStatus: REFUND_FINANCIAL_STATUS_CONFIRMED,
        payoutStatus: PAYOUT_STATUS,
        source: "admin",
        financialCalculationVersion: isKnownFinancialCalculationVersion(
          receipt.financialCalculationVersion,
        )
          ? receipt.financialCalculationVersion
          : null,
        requestFingerprint: fingerprint,
        idempotencyKey: eventId,
        lines: [],
        exhaustsRemaining: input.amountCents === remaining.remainingTotalMinor,
        receiptFullyRefundedAfter: nextStatus === RECEIPT_STATUS.REFUNDED,
      };

      await tx.insert(posReceiptEvents).values({
        orgId: receipt.orgId,
        customerId: receipt.customerId,
        deviceId: receipt.deviceId,
        receiptId: receipt.id,
        receiptNumber: receipt.receiptNumber,
        eventId,
        eventType,
        occurredAt,
        actor,
        payload,
        schemaVersion: 1,
        syncBatchId: null,
      });

      await tx
        .update(posReceipts)
        .set({
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(eq(posReceipts.id, receipt.id));

      return {
        ok: true as const,
        data: { receiptId: receipt.id, eventId },
      };
    });
  } catch (err: unknown) {
    if (isUniqueViolation(err)) {
      return { ok: true, replayed: true, data: { receiptId: unlocked.id, eventId } };
    }
    throw err;
  }
}
