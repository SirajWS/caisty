/**
 * Authoritative Cloud receipt snapshot for POS pull and targeted retrieval.
 * Reuses posRefundCalc + computeRefundedAmountCents. Does not recalculate
 * stored receipt gross/net/tax from catalog.
 */
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { asPosQuantity, getCurrencyPrecision } from "../../../../packages/business-currency/src/index.ts";

import { db } from "../db/client.js";
import {
  posOrderLines,
  posOrders,
  posReceiptEvents,
  posReceipts,
  posSalePayments,
} from "../db/schema/posSync.js";
import {
  buildOriginalLineSnapshots,
  remainingRefundable,
  type PreviousRefundRow,
} from "./posRefundCalc.js";
import {
  computeRefundedAmountCents,
  isRefundEventType,
  normalizePaymentMethodBucket,
} from "./receiptEventPayload.js";
import { RECEIPT_EVENT_TYPES } from "./receiptEventTypes.js";
import { loadReceiptByIdentity, type ReceiptIdentityLookup } from "./receiptIdentity.js";
import type {
  PosPullReceiptCorrectionEvent,
  PosPullReceiptOriginalLine,
  PosPullReceiptOriginalPayment,
  PosPullReceiptSnapshot,
} from "../posSync/types.js";

export const MAX_RECEIPT_CORRECTION_EVENTS = 32;

type ReceiptRow = {
  id: string;
  orgId: string;
  deviceId: string;
  localReceiptId: string;
  localOrderId: string | null;
  receiptNumber: string | null;
  netCents: number;
  taxCents: number;
  grossCents: number;
  currency: string;
  fiscalStatus: string;
  status: string;
  soldAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

type PaymentRow = {
  deviceId: string;
  localReceiptId: string | null;
  localOrderId: string | null;
  localPaymentId: string;
  method: string;
  amountCents: number;
  currency: string;
  paidAt: Date;
};

type LineRow = {
  id: string;
  orderId: string;
  lineIndex: number;
  productName: string | null;
  sku: string | null;
  quantity: unknown;
  unitPriceCents: number;
  lineTotalCents: number;
  taxRateBps: number | null;
};

type EventRow = {
  eventId: string;
  receiptId: string;
  eventType: string;
  occurredAt: Date;
  payload: unknown;
};

function iso(value: Date | string) {
  return value instanceof Date ? value.toISOString() : String(value);
}

function uniqueByEventId<T extends { eventId: string }>(events: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const event of events) {
    if (!event.eventId || seen.has(event.eventId)) continue;
    seen.add(event.eventId);
    out.push(event);
  }
  return out;
}

function payloadRecord(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

function previousFromEvents(events: EventRow[]): PreviousRefundRow[] {
  const rows: PreviousRefundRow[] = [];
  for (const event of uniqueByEventId(events)) {
    if (!isRefundEventType(event.eventType)) continue;
    const payload = payloadRecord(event.payload);
    rows.push({
      eventId: event.eventId,
      amountCents: payload.amountCents,
      taxCents: payload.taxCents,
      lines: Array.isArray(payload.lines)
        ? (payload.lines as PreviousRefundRow["lines"])
        : [],
    });
  }
  return rows;
}

function paymentsForReceipt(receipt: ReceiptRow, payments: PaymentRow[]): PaymentRow[] {
  return payments.filter((row) => {
    if (row.deviceId !== receipt.deviceId) return false;
    if (row.localReceiptId && row.localReceiptId === receipt.localReceiptId) return true;
    if (
      receipt.localOrderId &&
      row.localOrderId &&
      row.localOrderId === receipt.localOrderId
    ) {
      return true;
    }
    return false;
  });
}

function originalPaymentSummary(payments: PaymentRow[]): {
  originalPaymentMethod: string | null;
  originalPaymentPresent: boolean;
  mixedTender: boolean;
  originalPayments: PosPullReceiptOriginalPayment[];
} {
  const originalPayments = payments.map((row) => ({
    localPaymentId: row.localPaymentId,
    method: row.method,
    amountCents: row.amountCents,
    currency: row.currency,
    paidAt: iso(row.paidAt),
  }));
  if (payments.length === 0) {
    return {
      originalPaymentMethod: null,
      originalPaymentPresent: false,
      mixedTender: false,
      originalPayments: [],
    };
  }
  const mixedTender = payments.length > 1;
  if (mixedTender) {
    return {
      originalPaymentMethod: null,
      originalPaymentPresent: true,
      mixedTender: true,
      originalPayments,
    };
  }
  const raw = String(payments[0]?.method || "").trim();
  if (!raw) {
    return {
      originalPaymentMethod: null,
      originalPaymentPresent: true,
      mixedTender: false,
      originalPayments,
    };
  }
  return {
    originalPaymentMethod: normalizePaymentMethodBucket(raw),
    originalPaymentPresent: true,
    mixedTender: false,
    originalPayments,
  };
}

function lineComplete(line: {
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}): boolean {
  return (
    Number.isFinite(line.quantity) &&
    line.quantity > 0 &&
    Number.isInteger(line.unitPriceCents) &&
    Number.isInteger(line.lineTotalCents)
  );
}

export function composeReceiptSnapshot(input: {
  receipt: ReceiptRow;
  payments: PaymentRow[];
  orderLines: LineRow[];
  events: EventRow[];
  localPaymentId: string | null;
}): PosPullReceiptSnapshot {
  const receipt = input.receipt;
  const events = uniqueByEventId(input.events);
  const previous = previousFromEvents(events);
  const refundedAmountCents = computeRefundedAmountCents(
    events.map((event) => ({
      eventType: event.eventType,
      payload: payloadRecord(event.payload),
    })),
  );

  const rawLines = input.orderLines
    .map((line) => ({
      originalLineId: line.id,
      lineIndex: line.lineIndex,
      productName: line.productName,
      sku: line.sku,
      quantity: asPosQuantity(line.quantity),
      unitPriceCents: line.unitPriceCents,
      lineTotalCents: line.lineTotalCents,
      taxRateBps: line.taxRateBps,
    }))
    .filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);

  const originalLinesComplete =
    rawLines.length > 0 && rawLines.every((line) => lineComplete(line));
  const snapshots = originalLinesComplete
    ? buildOriginalLineSnapshots({
        grossCents: receipt.grossCents,
        taxCents: receipt.taxCents,
        lines: rawLines,
      })
    : [];
  const remaining = remainingRefundable({
    originalGrossCents: receipt.grossCents,
    originalTaxCents: receipt.taxCents,
    lines: snapshots,
    previous,
  });

  const originalLines: PosPullReceiptOriginalLine[] = originalLinesComplete
    ? remaining.lines.map((line) => {
        const stored = rawLines.find((row) => row.lineIndex === line.lineIndex);
        const originalDiscountCents = Math.max(
          0,
          (stored?.lineTotalCents ?? line.lineTotalCents) - line.afterCartCents,
        );
        return {
          originalLineId: stored?.originalLineId ?? null,
          lineIndex: line.lineIndex,
          sku: line.sku,
          productName: line.productName,
          originalQty: line.originalQty,
          unitPriceCents: line.unitPriceCents,
          originalDiscountCents,
          originalLineGrossCents: line.afterCartCents,
          originalLineNetCents: Math.max(0, line.afterCartCents - line.taxCents),
          originalLineTaxCents: line.taxCents,
          taxRateBps: line.taxRateBps,
          complete: true,
          refundedQty: line.refundedQty,
          remainingQty: line.remainingQty,
        };
      })
    : [];

  const payment = originalPaymentSummary(input.payments);
  const correctionSource = events
    .filter(
      (event) =>
        event.eventType === RECEIPT_EVENT_TYPES.REFUND ||
        event.eventType === RECEIPT_EVENT_TYPES.PARTIAL_REFUND ||
        event.eventType === RECEIPT_EVENT_TYPES.PAYMENT_CHANGED ||
        event.eventType === RECEIPT_EVENT_TYPES.VOIDED,
    )
    .sort((a, b) => iso(a.occurredAt).localeCompare(iso(b.occurredAt)));
  const correctionEvents: PosPullReceiptCorrectionEvent[] = correctionSource
    .slice(0, MAX_RECEIPT_CORRECTION_EVENTS)
    .map((event) => ({
      eventId: event.eventId,
      eventType: event.eventType,
      occurredAt: iso(event.occurredAt),
    }));
  const refundEventCount = events.filter((event) => isRefundEventType(event.eventType)).length;

  return {
    id: receipt.id,
    localReceiptId: receipt.localReceiptId,
    localOrderId: receipt.localOrderId,
    localPaymentId: input.localPaymentId,
    sourceDeviceId: receipt.deviceId,
    receiptNumber: receipt.receiptNumber,
    netCents: receipt.netCents,
    taxCents: receipt.taxCents,
    grossCents: receipt.grossCents,
    currency: receipt.currency,
    fiscalStatus: receipt.fiscalStatus,
    status: receipt.status,
    soldAt: iso(receipt.soldAt),
    createdAt: iso(receipt.createdAt),
    updatedAt: iso(receipt.updatedAt),
    currencyPrecision: getCurrencyPrecision(receipt.currency),
    originalPaymentMethod: payment.originalPaymentMethod,
    originalPaymentPresent: payment.originalPaymentPresent,
    mixedTender: payment.mixedTender,
    originalPayments: payment.originalPayments,
    originalLinesComplete,
    originalLines,
    quantityRefundsSupported: originalLinesComplete && !remaining.ambiguousLineQty,
    refundedAmountCents,
    remainingAmountCents: remaining.remainingTotalMinor,
    refundEventCount,
    correctionEvents,
    correctionEventsTruncated: correctionSource.length > MAX_RECEIPT_CORRECTION_EVENTS,
    legacyIncomplete: !originalLinesComplete || !payment.originalPaymentPresent,
  };
}

export async function hydrateReceiptSnapshots(
  orgId: string,
  receipts: ReceiptRow[],
  localPaymentIdByReceipt: Map<string, string | null>,
): Promise<PosPullReceiptSnapshot[]> {
  if (receipts.length === 0) return [];

  const localReceiptIds = [...new Set(receipts.map((row) => row.localReceiptId))];
  const deviceIds = [...new Set(receipts.map((row) => row.deviceId))];
  const localOrderIds = [
    ...new Set(receipts.map((row) => row.localOrderId).filter((id): id is string => Boolean(id))),
  ];
  const receiptIds = receipts.map((row) => row.id);

  const payments =
    localReceiptIds.length > 0 && deviceIds.length > 0
      ? await db
          .select({
            deviceId: posSalePayments.deviceId,
            localReceiptId: posSalePayments.localReceiptId,
            localOrderId: posSalePayments.localOrderId,
            localPaymentId: posSalePayments.localPaymentId,
            method: posSalePayments.method,
            amountCents: posSalePayments.amountCents,
            currency: posSalePayments.currency,
            paidAt: posSalePayments.paidAt,
          })
          .from(posSalePayments)
          .where(
            and(
              eq(posSalePayments.orgId, orgId),
              inArray(posSalePayments.deviceId, deviceIds),
              or(
                inArray(posSalePayments.localReceiptId, localReceiptIds),
                localOrderIds.length > 0
                  ? inArray(posSalePayments.localOrderId, localOrderIds)
                  : sql`false`,
              ),
            ),
          )
      : [];

  const orders =
    localOrderIds.length > 0
      ? await db
          .select({
            id: posOrders.id,
            deviceId: posOrders.deviceId,
            localOrderId: posOrders.localOrderId,
          })
          .from(posOrders)
          .where(and(eq(posOrders.orgId, orgId), inArray(posOrders.localOrderId, localOrderIds)))
      : [];

  const orderIds = orders.map((row) => row.id);
  const lines: LineRow[] =
    orderIds.length > 0
      ? await db
          .select({
            id: posOrderLines.id,
            orderId: posOrderLines.orderId,
            lineIndex: posOrderLines.lineIndex,
            productName: posOrderLines.productName,
            sku: posOrderLines.sku,
            quantity: posOrderLines.quantity,
            unitPriceCents: posOrderLines.unitPriceCents,
            lineTotalCents: posOrderLines.lineTotalCents,
            taxRateBps: posOrderLines.taxRateBps,
          })
          .from(posOrderLines)
          .where(and(eq(posOrderLines.orgId, orgId), inArray(posOrderLines.orderId, orderIds)))
          .orderBy(asc(posOrderLines.lineIndex))
      : [];

  const events: EventRow[] =
    receiptIds.length > 0
      ? await db
          .select({
            eventId: posReceiptEvents.eventId,
            receiptId: posReceiptEvents.receiptId,
            eventType: posReceiptEvents.eventType,
            occurredAt: posReceiptEvents.occurredAt,
            payload: posReceiptEvents.payload,
          })
          .from(posReceiptEvents)
          .where(
            and(eq(posReceiptEvents.orgId, orgId), inArray(posReceiptEvents.receiptId, receiptIds)),
          )
          .orderBy(asc(posReceiptEvents.occurredAt), asc(posReceiptEvents.id))
      : [];

  const orderIdByDeviceLocal = new Map(
    orders.map((row) => [`${row.deviceId}:${row.localOrderId}`, row.id]),
  );

  return receipts.map((receipt) => {
    const orderId = receipt.localOrderId
      ? orderIdByDeviceLocal.get(`${receipt.deviceId}:${receipt.localOrderId}`)
      : undefined;
    return composeReceiptSnapshot({
      receipt,
      payments: paymentsForReceipt(receipt, payments),
      orderLines: orderId ? lines.filter((line) => line.orderId === orderId) : [],
      events: events.filter((event) => event.receiptId === receipt.id),
      localPaymentId: localPaymentIdByReceipt.get(receipt.id) ?? null,
    });
  });
}

export async function loadReceiptSnapshotByIdentity(
  orgId: string,
  receiptId: string,
  deviceId: string,
): Promise<
  | { ok: true; snapshot: PosPullReceiptSnapshot }
  | Extract<ReceiptIdentityLookup, { ok: false }>
> {
  const resolved = await loadReceiptByIdentity(orgId, receiptId, deviceId);
  if (!resolved.ok) return resolved;
  const receipt = resolved.receipt;
  const [full] = await db
    .select()
    .from(posReceipts)
    .where(and(eq(posReceipts.id, receipt.id), eq(posReceipts.orgId, orgId)))
    .limit(1);
  if (!full) {
    return { ok: false, code: "receipt_not_found", message: "Receipt not found.", statusCode: 404 };
  }
  const [snapshot] = await hydrateReceiptSnapshots(orgId, [full], new Map([[full.id, null]]));
  return { ok: true, snapshot };
}
