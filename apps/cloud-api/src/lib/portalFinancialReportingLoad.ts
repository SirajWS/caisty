/**
 * Organization-scoped loader for REFUND.4a dashboard/reporting periods.
 * Loads period sales, period refund events, and original receipts referenced
 * by those events (including prior-day sales) without treating correction
 * documents as extra transactions.
 */

import type { VatByCalculation } from "./financialReporting.js";
import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import {
  posOrderLines,
  posOrders,
  posReceiptEvents,
  posReceiptOriginalLines,
  posReceipts,
  posSalePayments,
} from "../db/schema/posSync.js";
import {
  aggregateFinancialReporting,
  groupProductsByDisplayName,
  mapPosRecordsToReportingInput,
  milliToQuantity,
  type FinancialPaymentTotals,
  type FinancialReportingResult,
} from "./financialReporting.js";
import { isRefundEventType } from "./receiptEventPayload.js";
import {
  asReportWindow,
  windowTimeZone,
  reportsTodayIso,
  sqlInReportWindow,
  type SalesPeriodInput,
} from "./portalReportsPeriod.js";
import {
  averageOrderMinor,
  customerDeviceScope,
  loadActiveBusinessCurrency,
} from "./portalSalesSummary.js";
import { RECEIPT_EVENT_TYPES } from "./receiptEventTypes.js";

export type PortalPosFinancialPayments = FinancialPaymentTotals;

export type PortalPosFinancialLayer = {
  grossMinor: number;
  netMinor: number;
  vatMinor: number;
  incompleteNetVat: boolean;
  payments: PortalPosFinancialPayments;
};

export type PortalPosFinancialSummary = {
  timezone: string;
  period: {
    fromInclusive: string | null;
    toInclusive: string | null;
  };
  salePeriodSemantics: "original_sold_at";
  refundPeriodSemantics: "confirmed_event_occurred_at";
  currency: string;
  currencyPrecision: number;
  original: PortalPosFinancialLayer & {
    receiptCount: number;
    version2ReceiptCount: number;
    unversionedReceiptCount: number;
    /** TAX.LEGACY.1: VAT split by calculation version (stored values only). */
    vatByCalculation: VatByCalculation;
  };
  refunded: PortalPosFinancialLayer & {
    confirmedEventCount: number;
    distinctReceiptCount: number;
    vatByCalculation: VatByCalculation;
  };
  /** TAX.LEGACY.1: the period contains receipts with legacy (as recorded) VAT. */
  legacyVatPresent: boolean;
  adjusted: PortalPosFinancialLayer;
  counts: {
    unpaidCancellationCount: number | null;
    unpaidCancellationAvailable: boolean;
    unpaidCancellationNote: string;
    fullyRefundedReceiptCount: number;
    partiallyRefundedReceiptCount: number;
    confirmedRefundEventCount: number;
    distinctRefundedReceiptCount: number;
    fullyRefundedCountSemantics: "sale_period_receipt_status";
    refundEventCountSemantics: "event_period";
  };
  averageOriginalReceiptMinor: number;
  exclusions: FinancialReportingResult["exclusions"];
  mixedCurrency: boolean;
  incompleteNetVat: boolean;
  cashHandoverVerified: false;
  providerPayoutVerified: false;
  fiscalReceiptsCount: number;
};

export type PortalProductReportingRow = {
  productKey: string;
  sku: string | null;
  productName: string;
  identityKind: string;
  originalQuantity: number | null;
  refundedQuantity: number | null;
  adjustedQuantity: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  adjustedGrossMinor: number;
  quantityAttributionComplete: boolean;
};

export type PortalProductNameGroup = {
  productName: string;
  skuCount: number;
  originalQuantity: number | null;
  refundedQuantity: number | null;
  adjustedQuantity: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  adjustedGrossMinor: number;
  quantityAttributionComplete: boolean;
};

export type PortalProductReporting = {
  rankingBasis: "adjusted_gross";
  products: PortalProductReportingRow[];
  nameGroups: PortalProductNameGroup[];
  unattributedOriginalGrossMinor: number;
  unattributedRefundedGrossMinor: number;
  unattributedAdjustedGrossMinor: number;
};

export function serializeProductReporting(
  result: FinancialReportingResult,
): PortalProductReporting {
  const qty = (milli: number | null) => milliToQuantity(milli);
  return {
    rankingBasis: "adjusted_gross",
    products: result.products.map((row) => ({
      productKey: row.productKey,
      sku: row.sku,
      productName: row.productName,
      identityKind: row.identityKind,
      originalQuantity: qty(row.originalQuantityMilli),
      refundedQuantity: qty(row.refundedQuantityMilli),
      adjustedQuantity: qty(row.adjustedQuantityMilli),
      originalGrossMinor: row.originalGrossMinor,
      refundedGrossMinor: row.refundedGrossMinor,
      adjustedGrossMinor: row.adjustedGrossMinor,
      quantityAttributionComplete: row.quantityAttributionComplete,
    })),
    nameGroups: groupProductsByDisplayName(result.products).map((group) => ({
      productName: group.productName,
      skuCount: group.skuCount,
      originalQuantity: qty(group.originalQuantityMilli),
      refundedQuantity: qty(group.refundedQuantityMilli),
      adjustedQuantity: qty(group.adjustedQuantityMilli),
      originalGrossMinor: group.originalGrossMinor,
      refundedGrossMinor: group.refundedGrossMinor,
      adjustedGrossMinor: group.adjustedGrossMinor,
      quantityAttributionComplete: group.quantityAttributionComplete,
    })),
    unattributedOriginalGrossMinor: result.unattributedOriginalGrossMinor,
    unattributedRefundedGrossMinor: result.unattributedRefundedGrossMinor,
    unattributedAdjustedGrossMinor:
      result.unattributedOriginalGrossMinor - result.unattributedRefundedGrossMinor,
  };
}

function addCalendarDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}

export function reportingCalendarBounds(
  period: SalesPeriodInput,
  now: Date = new Date(),
): { fromInclusive: string | null; toInclusive: string | null } {
  const window = asReportWindow(period);
  if (window.kind === "custom") {
    return { fromInclusive: window.from, toInclusive: window.to };
  }
  const today = reportsTodayIso(now, windowTimeZone(window));
  switch (window.period) {
    case "today":
      return { fromInclusive: today, toInclusive: today };
    case "yesterday": {
      const yesterday = addCalendarDays(today, -1);
      return { fromInclusive: yesterday, toInclusive: yesterday };
    }
    case "this_week":
      return { fromInclusive: isoWeekMonday(today), toInclusive: today };
    case "this_month":
      return { fromInclusive: `${today.slice(0, 7)}-01`, toInclusive: today };
    case "7_days":
      return { fromInclusive: addCalendarDays(today, -6), toInclusive: today };
    case "30_days":
      return { fromInclusive: addCalendarDays(today, -29), toInclusive: today };
    case "this_year":
      return { fromInclusive: `${today.slice(0, 4)}-01-01`, toInclusive: today };
    case "all_time":
      return { fromInclusive: null, toInclusive: null };
    default:
      return { fromInclusive: today, toInclusive: today };
  }
}

/** ISO week Monday for a YYYY-MM-DD calendar date (matches PostgreSQL date_trunc('week')). */
export function isoWeekMonday(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = utc.getUTCDay();
  const delta = weekday === 0 ? 6 : weekday - 1;
  utc.setUTCDate(utc.getUTCDate() - delta);
  return utc.toISOString().slice(0, 10);
}

function toIso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function serializePortalPosFinancial(
  result: FinancialReportingResult,
  extra: { unpaidCancellationCount: number | null; fiscalReceiptsCount: number },
): PortalPosFinancialSummary {
  const unpaidAvailable = extra.unpaidCancellationCount != null;
  return {
    timezone: result.timeZone,
    period: {
      fromInclusive: result.period.fromInclusive,
      toInclusive: result.period.toInclusive,
    },
    salePeriodSemantics: "original_sold_at",
    refundPeriodSemantics: "confirmed_event_occurred_at",
    currency: result.currency,
    currencyPrecision: result.currencyPrecision,
    original: {
      grossMinor: result.original.grossMinor,
      netMinor: result.original.netMinor,
      vatMinor: result.original.vatMinor,
      incompleteNetVat: result.original.incompleteNetVat,
      payments: result.original.payments,
      receiptCount: result.original.receiptCount,
      version2ReceiptCount: result.original.version2ReceiptCount,
      unversionedReceiptCount: result.original.unversionedReceiptCount,
      vatByCalculation: result.original.vatByCalculation,
    },
    refunded: {
      grossMinor: result.refunded.grossMinor,
      netMinor: result.refunded.netMinor,
      vatMinor: result.refunded.vatMinor,
      incompleteNetVat: result.refunded.incompleteNetVat,
      payments: result.refunded.payments,
      confirmedEventCount: result.refunded.confirmedEventCount,
      distinctReceiptCount: result.refunded.distinctReceiptCount,
      vatByCalculation: result.refunded.vatByCalculation,
    },
    legacyVatPresent:
      result.original.vatByCalculation.legacy.receiptCount > 0 ||
      result.refunded.vatByCalculation.legacy.receiptCount > 0,
    adjusted: {
      grossMinor: result.adjusted.grossMinor,
      netMinor: result.adjusted.netMinor,
      vatMinor: result.adjusted.vatMinor,
      incompleteNetVat: result.adjusted.incompleteNetVat,
      payments: result.adjusted.payments,
    },
    counts: {
      unpaidCancellationCount: extra.unpaidCancellationCount,
      unpaidCancellationAvailable: unpaidAvailable,
      unpaidCancellationNote:
        "Counts synced unpaid cancelled orders in the sale period only. Local POS cancellations that never reached Cloud are not included.",
      fullyRefundedReceiptCount: result.counts.fullyRefundedReceiptCount,
      partiallyRefundedReceiptCount: result.counts.partiallyRefundedReceiptCount,
      confirmedRefundEventCount: result.counts.confirmedRefundEventCount,
      distinctRefundedReceiptCount: result.counts.distinctRefundedReceiptCount,
      fullyRefundedCountSemantics: "sale_period_receipt_status",
      refundEventCountSemantics: "event_period",
    },
    averageOriginalReceiptMinor: averageOrderMinor(
      result.original.grossMinor,
      result.original.receiptCount,
    ),
    exclusions: result.exclusions,
    mixedCurrency: result.mixedCurrency,
    incompleteNetVat: result.adjusted.incompleteNetVat,
    cashHandoverVerified: false,
    providerPayoutVerified: false,
    fiscalReceiptsCount: extra.fiscalReceiptsCount,
  };
}

export async function loadPosFinancialReportingBundle(input: {
  orgId: string;
  customerId: string;
  period: SalesPeriodInput;
  now?: Date;
}): Promise<{
  finance: PortalPosFinancialSummary;
  aggregation: FinancialReportingResult;
}> {
  const { orgId, customerId } = input;
  const window = asReportWindow(input.period);
  const bounds = reportingCalendarBounds(input.period, input.now);
  const activeCurrency = await loadActiveBusinessCurrency(orgId);
  const deviceScope = customerDeviceScope(orgId, customerId);

  const periodReceipts = await db
    .select({
      id: posReceipts.id,
      orgId: posReceipts.orgId,
      deviceId: posReceipts.deviceId,
      localReceiptId: posReceipts.localReceiptId,
      localOrderId: posReceipts.localOrderId,
      soldAt: posReceipts.soldAt,
      grossCents: posReceipts.grossCents,
      netCents: posReceipts.netCents,
      taxCents: posReceipts.taxCents,
      currency: posReceipts.currency,
      status: posReceipts.status,
      financialCalculationVersion: posReceipts.financialCalculationVersion,
      fiscalStatus: posReceipts.fiscalStatus,
    })
    .from(posReceipts)
    .innerJoin(devices, eq(posReceipts.deviceId, devices.id))
    .where(
      and(
        eq(posReceipts.orgId, orgId),
        deviceScope,
        sqlInReportWindow(posReceipts.soldAt, window),
      ),
    );

  const periodEvents = await db
    .select({
      eventId: posReceiptEvents.eventId,
      orgId: posReceiptEvents.orgId,
      receiptId: posReceiptEvents.receiptId,
      eventType: posReceiptEvents.eventType,
      occurredAt: posReceiptEvents.occurredAt,
      payload: posReceiptEvents.payload,
    })
    .from(posReceiptEvents)
    .innerJoin(devices, eq(posReceiptEvents.deviceId, devices.id))
    .where(
      and(
        eq(posReceiptEvents.orgId, orgId),
        deviceScope,
        sqlInReportWindow(posReceiptEvents.occurredAt, window),
        inArray(posReceiptEvents.eventType, [
          RECEIPT_EVENT_TYPES.REFUND,
          RECEIPT_EVENT_TYPES.PARTIAL_REFUND,
        ]),
      ),
    );

  const periodIds = new Set(periodReceipts.map((row) => row.id));
  const extraIds = [
    ...new Set(
      periodEvents
        .map((event) => event.receiptId)
        .filter((id) => !periodIds.has(id)),
    ),
  ];

  const extraReceipts =
    extraIds.length === 0
      ? []
      : await db
          .select({
            id: posReceipts.id,
            orgId: posReceipts.orgId,
            deviceId: posReceipts.deviceId,
            localReceiptId: posReceipts.localReceiptId,
            localOrderId: posReceipts.localOrderId,
            soldAt: posReceipts.soldAt,
            grossCents: posReceipts.grossCents,
            netCents: posReceipts.netCents,
            taxCents: posReceipts.taxCents,
            currency: posReceipts.currency,
            status: posReceipts.status,
            financialCalculationVersion: posReceipts.financialCalculationVersion,
            fiscalStatus: posReceipts.fiscalStatus,
          })
          .from(posReceipts)
          .innerJoin(devices, eq(posReceipts.deviceId, devices.id))
          .where(
            and(
              eq(posReceipts.orgId, orgId),
              deviceScope,
              inArray(posReceipts.id, extraIds),
            ),
          );

  const receipts = [...periodReceipts, ...extraReceipts];
  const receiptIds = receipts.map((row) => row.id);
  const localReceiptIds = receipts.map((row) => row.localReceiptId);

  const payments =
    localReceiptIds.length === 0
      ? []
      : await db
          .select({
            orgId: posSalePayments.orgId,
            deviceId: posSalePayments.deviceId,
            localReceiptId: posSalePayments.localReceiptId,
            method: posSalePayments.method,
            amountCents: posSalePayments.amountCents,
            currency: posSalePayments.currency,
          })
          .from(posSalePayments)
          .innerJoin(devices, eq(posSalePayments.deviceId, devices.id))
          .where(
            and(
              eq(posSalePayments.orgId, orgId),
              deviceScope,
              inArray(posSalePayments.localReceiptId, localReceiptIds),
            ),
          );

  const originalLines =
    receiptIds.length === 0
      ? []
      : await db
          .select({
            receiptId: posReceiptOriginalLines.receiptId,
            sku: posReceiptOriginalLines.sku,
            catalogProductId: posReceiptOriginalLines.catalogProductId,
            originalLineId: posReceiptOriginalLines.originalLineId,
            lineIndex: posReceiptOriginalLines.lineIndex,
            productName: posReceiptOriginalLines.productName,
            quantity: posReceiptOriginalLines.quantity,
            finalGrossCents: posReceiptOriginalLines.finalGrossCents,
            netCents: posReceiptOriginalLines.netCents,
            taxCents: posReceiptOriginalLines.taxCents,
          })
          .from(posReceiptOriginalLines)
          .where(
            and(
              eq(posReceiptOriginalLines.orgId, orgId),
              inArray(posReceiptOriginalLines.receiptId, receiptIds),
            ),
          );

  const receiptsWithOriginal = new Set(originalLines.map((line) => line.receiptId));
  const fallbackOrders = receipts.filter(
    (row) => row.localOrderId && !receiptsWithOriginal.has(row.id),
  );
  const orderKeys = fallbackOrders.map((row) => row.localOrderId as string);

  const orderLines =
    orderKeys.length === 0
      ? []
      : await db
          .select({
            orgId: posOrders.orgId,
            deviceId: posOrders.deviceId,
            localOrderId: posOrders.localOrderId,
            sku: posOrderLines.sku,
            productName: posOrderLines.productName,
            lineIndex: posOrderLines.lineIndex,
            quantity: posOrderLines.quantity,
            lineTotalCents: posOrderLines.lineTotalCents,
          })
          .from(posOrderLines)
          .innerJoin(posOrders, eq(posOrderLines.orderId, posOrders.id))
          .innerJoin(devices, eq(posOrders.deviceId, devices.id))
          .where(
            and(
              eq(posOrders.orgId, orgId),
              deviceScope,
              inArray(posOrders.localOrderId, orderKeys),
            ),
          );

  const [cancellationRow] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(posOrders)
    .innerJoin(devices, eq(posOrders.deviceId, devices.id))
    .where(
      and(
        eq(posOrders.orgId, orgId),
        deviceScope,
        sqlInReportWindow(posOrders.soldAt, window),
        sql`lower(coalesce(${posOrders.status}, '')) in ('cancelled', 'canceled')`,
        sql`lower(coalesce(${posOrders.paymentStatus}, '')) is distinct from 'paid'`,
      ),
    );

  const mapped = mapPosRecordsToReportingInput({
    receipts: receipts.map((row) => ({
      id: row.id,
      orgId: row.orgId,
      deviceId: row.deviceId,
      localReceiptId: row.localReceiptId,
      localOrderId: row.localOrderId,
      soldAt: toIso(row.soldAt),
      grossCents: row.grossCents,
      netCents: row.netCents,
      taxCents: row.taxCents,
      currency: row.currency,
      status: row.status,
      financialCalculationVersion: row.financialCalculationVersion,
    })),
    payments: payments.map((row) => ({
      orgId: row.orgId,
      deviceId: row.deviceId,
      localReceiptId: row.localReceiptId,
      method: row.method,
      amountCents: row.amountCents,
      currency: row.currency,
    })),
    events: periodEvents
      .filter((event) => isRefundEventType(event.eventType))
      .map((event) => ({
        eventId: event.eventId,
        orgId: event.orgId,
        receiptId: event.receiptId,
        eventType: event.eventType,
        occurredAt: toIso(event.occurredAt),
        payload: (event.payload ?? {}) as Record<string, unknown>,
      })),
    originalLines: originalLines.map((row) => ({
      receiptId: row.receiptId,
      sku: row.sku,
      // REPORTS.PRODUCT.IDENTITY.1 — org-verified catalog identity (null for
      // historical and local-only lines, which keep their sku-based key).
      catalogProductId: row.catalogProductId ?? null,
      originalLineId: row.originalLineId,
      lineIndex: row.lineIndex,
      productName: row.productName,
      quantity: row.quantity,
      finalGrossCents: row.finalGrossCents,
      netCents: row.netCents,
      taxCents: row.taxCents,
    })),
    orderLines: orderLines.map((row) => ({
      orgId: row.orgId,
      deviceId: row.deviceId,
      localOrderId: row.localOrderId,
      sku: row.sku,
      productName: row.productName,
      lineIndex: row.lineIndex,
      quantity: row.quantity,
      lineTotalCents: row.lineTotalCents,
    })),
  });

  const aggregated = aggregateFinancialReporting({
    ...mapped,
    period: bounds,
    timeZone: windowTimeZone(window),
    // CURRENCY.INTL.1 — no TND default: an unset/unsupported business currency
    // includes nothing in active-currency totals (rows are flagged instead).
    activeCurrency: activeCurrency || "",
    orgId,
  });

  const fiscalReceiptsCount = periodReceipts.filter((row) => {
    const fiscal = (row.fiscalStatus ?? "").trim().toLowerCase();
    return Boolean(fiscal && fiscal !== "pending");
  }).length;

  return {
    finance: serializePortalPosFinancial(aggregated, {
      unpaidCancellationCount: cancellationRow?.count ?? 0,
      fiscalReceiptsCount,
    }),
    aggregation: aggregated,
  };
}

export async function loadPosFinancialReportingForPeriod(input: {
  orgId: string;
  customerId: string;
  period: SalesPeriodInput;
  now?: Date;
}): Promise<PortalPosFinancialSummary> {
  const loaded = await loadPosFinancialReportingBundle(input);
  return loaded.finance;
}
