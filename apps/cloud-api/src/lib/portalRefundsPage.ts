/**
 * REFUND.4e — organization-wide cancellations & refunds overview.
 *
 * Confirmed refunds: pos_receipt_events (occurredAt), confirmed monetary only.
 * Unpaid cancellations: cancelled/canceled unpaid pos_orders (soldAt window —
 * same predicate as financialReporting unpaidCancellationCount). No monetary
 * refund amounts are invented for unpaid cancellations.
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import {
  posOrders,
  posReceiptEvents,
  posReceipts,
} from "../db/schema/posSync.js";
import {
  buildCorrectionReceiptDocuments,
  type CorrectionEventRecord,
} from "./correctionReceiptDocument.js";
import { loadCorrectionDisplayContext } from "./correctionReceiptDocumentService.js";
import {
  isConfirmedMonetaryRefund,
} from "./financialReporting.js";
import {
  loadPosFinancialReportingBundle,
  type PortalPosFinancialSummary,
} from "./portalFinancialReportingLoad.js";
import {
  asReportWindow,
  windowTimeZone,
  sqlInReportWindow,
  type PortalReportsWindow,
  type SalesPeriodInput,
} from "./portalReportsPeriod.js";
import { isRefundEventType } from "./receiptEventPayload.js";
import { RECEIPT_EVENT_TYPES } from "./receiptEventTypes.js";

export const REFUNDS_PAGE_DEFAULT = 50;
export const REFUNDS_PAGE_MAX = 100;
export const REFUNDS_EXPORT_MAX = 5000;

export type PortalRefundsEventKind =
  | "all"
  | "refund"
  | "unpaid_cancellation";

export type PortalRefundClassificationFilter =
  | "all"
  | "partial"
  | "full";

export type PortalRefundsEventRow = {
  kind: "refund" | "unpaid_cancellation";
  eventId: string;
  occurredAt: string;
  eventType: "partial_refund" | "full_refund" | "unpaid_cancellation";
  refundClassification: "partial" | "full" | "unknown" | null;
  receiptId: string | null;
  receiptNumber: string | null;
  correctionDocumentId: string | null;
  correctionDisplayReference: string | null;
  localOrderId: string | null;
  reason: string | null;
  originalGrossMinor: number | null;
  refundedGrossMinor: number | null;
  refundedNetMinor: number | null;
  refundedVatMinor: number | null;
  /** TAX.LEGACY.1: original receipt's calculation version (2, 1 or null = not recorded). */
  financialCalculationVersion?: number | null;
  cumulativeRefundedGrossMinor: number | null;
  remainingGrossMinor: number | null;
  /** Operational estimate only — never a financial refund amount. */
  estimatedOrderGrossMinor: number | null;
  paymentMethod: string | null;
  originDeviceId: string | null;
  originDeviceName: string | null;
  executionDeviceId: string | null;
  executionDeviceName: string | null;
  /** Original audit identity (unchanged). */
  actor: string | null;
  /** EMP.1e — employee who executed the refund (display only). */
  employeeId: string | null;
  employeeName: string | null;
  currency: string;
  status: string;
  financialApplicable: boolean;
  providerPayoutStatus: string | null;
  originalSoldAt: string | null;
};

export type PortalRefundsSummary = {
  confirmedRefundedGrossMinor: number;
  confirmedRefundedNetMinor: number;
  confirmedRefundedVatMinor: number;
  confirmedRefundEventCount: number;
  distinctAffectedReceipts: number;
  fullyRefundedReceipts: number;
  partiallyRefundedReceipts: number;
  unpaidCancellationCount: number;
  unpaidCancellationAvailable: boolean;
  unpaidCancellationNote: string;
  fullyRefundedCountSemantics: string;
  refundEventCountSemantics: string;
  payments: {
    cashMinor: number;
    cardMinor: number;
    voucherMinor: number;
    otherMinor: number;
    unallocatedMinor: number;
    totalMinor: number;
  };
  currency: string;
  currencyPrecision: number;
  posFinancial: PortalPosFinancialSummary;
};

export type PortalRefundsPageResponse = {
  timezone: string;
  period: string;
  from: string | null;
  to: string | null;
  summary: PortalRefundsSummary;
  events: PortalRefundsEventRow[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
    page: number;
    totalPages: number;
  };
  filterOptions: {
    devices: Array<{ id: string; name: string; stationCode: string | null }>;
  };
};

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseIntParam(
  raw: string | undefined,
  fallback: number,
  max: number,
): number {
  const n = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, max);
}

function optionalString(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

function payloadRecord(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

function customerDeviceScope(orgId: string, customerId: string) {
  return and(eq(devices.orgId, orgId), eq(devices.customerId, customerId));
}

function periodResponseMeta(window: PortalReportsWindow): {
  period: string;
  from: string | null;
  to: string | null;
} {
  if (window.kind === "custom") {
    return { period: "custom", from: window.from, to: window.to };
  }
  return { period: window.period, from: null, to: null };
}

function matchesSearch(row: PortalRefundsEventRow, search: string): boolean {
  if (!search) return true;
  const q = search.toLowerCase();
  const hay = [
    row.receiptNumber,
    row.correctionDisplayReference,
    row.correctionDocumentId,
    row.eventId,
    row.localOrderId,
    row.reason,
    row.actor,
    row.originDeviceName,
    row.executionDeviceName,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

export async function fetchPortalRefundsPage(input: {
  orgId: string;
  customerId: string;
  period: SalesPeriodInput;
  search?: string;
  eventType?: string;
  refundType?: string;
  paymentMethod?: string;
  originDeviceId?: string;
  executionDeviceId?: string;
  actorId?: string;
  limit?: string;
  offset?: string;
  page?: string;
  exportAll?: boolean;
}): Promise<PortalRefundsPageResponse> {
  const window = asReportWindow(input.period);
  const meta = periodResponseMeta(window);
  const search = String(input.search || "").trim();
  const eventKindRaw = String(input.eventType || "all").trim().toLowerCase();
  const eventKind: PortalRefundsEventKind =
    eventKindRaw === "refund" ||
    eventKindRaw === "refunds" ||
    eventKindRaw === "unpaid_cancellation" ||
    eventKindRaw === "unpaid_cancellations"
      ? eventKindRaw.startsWith("unpaid")
        ? "unpaid_cancellation"
        : "refund"
      : "all";
  const refundTypeRaw = String(input.refundType || "all").trim().toLowerCase();
  const refundType: PortalRefundClassificationFilter =
    refundTypeRaw === "partial" || refundTypeRaw === "full"
      ? refundTypeRaw
      : "all";
  const paymentMethod = String(input.paymentMethod || "all")
    .trim()
    .toLowerCase();
  const originDeviceId = optionalString(input.originDeviceId);
  const executionDeviceId = optionalString(input.executionDeviceId);
  const actorId = optionalString(input.actorId);

  const limit = input.exportAll
    ? REFUNDS_EXPORT_MAX
    : parseIntParam(input.limit, REFUNDS_PAGE_DEFAULT, REFUNDS_PAGE_MAX);
  let offset = parseIntParam(input.offset, 0, 1_000_000);
  if (input.page != null && String(input.page).trim() !== "") {
    const pageNum = Math.max(1, parseIntParam(input.page, 1, 1_000_000));
    offset = (pageNum - 1) * limit;
  }

  const financeBundle = await loadPosFinancialReportingBundle({
    orgId: input.orgId,
    customerId: input.customerId,
    period: input.period,
  });
  const finance = financeBundle.finance;
  const fromInclusive =
    finance.period.fromInclusive || meta.from || null;
  const toInclusive = finance.period.toInclusive || meta.to || null;

  const summary: PortalRefundsSummary = {
    confirmedRefundedGrossMinor: finance.refunded.grossMinor,
    confirmedRefundedNetMinor: finance.refunded.netMinor,
    confirmedRefundedVatMinor: finance.refunded.vatMinor,
    confirmedRefundEventCount: finance.counts.confirmedRefundEventCount,
    distinctAffectedReceipts: finance.counts.distinctRefundedReceiptCount,
    fullyRefundedReceipts: finance.counts.fullyRefundedReceiptCount,
    partiallyRefundedReceipts: finance.counts.partiallyRefundedReceiptCount,
    unpaidCancellationCount: finance.counts.unpaidCancellationCount ?? 0,
    unpaidCancellationAvailable: finance.counts.unpaidCancellationAvailable,
    unpaidCancellationNote: finance.counts.unpaidCancellationNote,
    fullyRefundedCountSemantics: finance.counts.fullyRefundedCountSemantics,
    refundEventCountSemantics: finance.counts.refundEventCountSemantics,
    payments: {
      cashMinor: finance.refunded.payments.cashMinor,
      cardMinor: finance.refunded.payments.cardMinor,
      voucherMinor: finance.refunded.payments.voucherMinor,
      otherMinor: finance.refunded.payments.otherMinor,
      unallocatedMinor: finance.refunded.payments.unallocatedMinor,
      totalMinor: finance.refunded.grossMinor,
    },
    currency: finance.currency,
    currencyPrecision: finance.currencyPrecision,
    posFinancial: finance,
  };

  const deviceScope = customerDeviceScope(input.orgId, input.customerId);

  const orgDevices = await db
    .select({
      id: devices.id,
      name: devices.name,
      stationCode: devices.stationCode,
    })
    .from(devices)
    .where(and(eq(devices.orgId, input.orgId), eq(devices.customerId, input.customerId)));
  const deviceNameById = new Map(
    orgDevices.map((d) => [d.id, d.name || d.stationCode || d.id]),
  );

  const events: PortalRefundsEventRow[] = [];

  if (eventKind === "all" || eventKind === "refund") {
    const refundRows = await db
      .select({
        eventId: posReceiptEvents.eventId,
        receiptId: posReceiptEvents.receiptId,
        receiptNumber: posReceiptEvents.receiptNumber,
        eventType: posReceiptEvents.eventType,
        occurredAt: posReceiptEvents.occurredAt,
        actor: posReceiptEvents.actor,
        deviceId: posReceiptEvents.deviceId,
        payload: posReceiptEvents.payload,
        receiptGross: posReceipts.grossCents,
        receiptNet: posReceipts.netCents,
        receiptTax: posReceipts.taxCents,
        receiptCurrency: posReceipts.currency,
        receiptStatus: posReceipts.status,
        receiptSoldAt: posReceipts.soldAt,
        receiptDeviceId: posReceipts.deviceId,
        receiptLocalOrderId: posReceipts.localOrderId,
        receiptNumberLive: posReceipts.receiptNumber,
        financialCalculationVersion: posReceipts.financialCalculationVersion,
      })
      .from(posReceiptEvents)
      .innerJoin(devices, eq(posReceiptEvents.deviceId, devices.id))
      .innerJoin(posReceipts, eq(posReceiptEvents.receiptId, posReceipts.id))
      .where(
        and(
          eq(posReceiptEvents.orgId, input.orgId),
          deviceScope,
          sqlInReportWindow(posReceiptEvents.occurredAt, window),
          inArray(posReceiptEvents.eventType, [
            RECEIPT_EVENT_TYPES.REFUND,
            RECEIPT_EVENT_TYPES.PARTIAL_REFUND,
          ]),
        ),
      )
      .orderBy(desc(posReceiptEvents.occurredAt), desc(posReceiptEvents.eventId));

    const displayContext = refundRows.length
      ? await loadCorrectionDisplayContext(
          input.orgId,
          refundRows[0]!.receiptDeviceId,
          refundRows,
        )
      : undefined;

    // Group by receipt to project cumulative/remaining via correction documents.
    const byReceipt = new Map<string, typeof refundRows>();
    for (const row of refundRows) {
      const list = byReceipt.get(row.receiptId) || [];
      list.push(row);
      byReceipt.set(row.receiptId, list);
    }

    for (const [receiptId, rows] of byReceipt) {
      const head = rows[0]!;
      const correctionEvents: CorrectionEventRecord[] = rows.map((row) => ({
        eventId: row.eventId,
        eventType: row.eventType,
        occurredAt: row.occurredAt,
        actor: row.actor,
        deviceId: row.deviceId,
        payload: row.payload,
      }));
      const documents = buildCorrectionReceiptDocuments({
        receipt: {
          id: receiptId,
          orgId: input.orgId,
          deviceId: head.receiptDeviceId,
          receiptNumber: head.receiptNumberLive || head.receiptNumber,
          grossCents: head.receiptGross,
          netCents: head.receiptNet,
          taxCents: head.receiptTax,
          currency: head.receiptCurrency,
          financialCalculationVersion: head.financialCalculationVersion,
        },
        events: correctionEvents,
        ...displayContext,
      });
      const docByEvent = new Map(
        documents.map((doc) => [doc.correctionDocumentId, doc]),
      );

      for (const row of rows) {
        const payload = payloadRecord(row.payload);
        if (
          !isConfirmedMonetaryRefund({
            eventType: row.eventType,
            financialStatus: optionalString(payload.financialStatus),
          })
        ) {
          continue;
        }
        if (!isRefundEventType(row.eventType)) continue;

        const doc = docByEvent.get(row.eventId);
        const classification =
          doc?.refundClassification === "final"
            ? "full"
            : doc?.refundClassification === "partial"
              ? "partial"
              : row.eventType === RECEIPT_EVENT_TYPES.PARTIAL_REFUND
                ? "partial"
                : row.eventType === RECEIPT_EVENT_TYPES.REFUND
                  ? "full"
                  : "unknown";

        const occurredAt = toIso(row.occurredAt);
        if (!occurredAt) continue;

        const originId =
          optionalString(payload.originalSaleDeviceId) || row.receiptDeviceId;
        const execId =
          optionalString(payload.refundDeviceId) || row.deviceId || null;
        const payMethod =
          optionalString(payload.refundPaymentMethod) ||
          optionalString(payload.originalPaymentMethod) ||
          null;

        events.push({
          kind: "refund",
          eventId: row.eventId,
          occurredAt,
          eventType:
            classification === "partial" ? "partial_refund" : "full_refund",
          refundClassification: classification,
          receiptId,
          receiptNumber:
            head.receiptNumberLive || head.receiptNumber || null,
          correctionDocumentId: row.eventId,
          correctionDisplayReference: doc?.displayReference || row.eventId,
          localOrderId:
            optionalString(payload.localOrderId) ||
            head.receiptLocalOrderId ||
            null,
          reason:
            optionalString(payload.reasonLabel) ||
            optionalString(payload.reasonText) ||
            optionalString(payload.reasonCode) ||
            doc?.refundReasonLabel ||
            null,
          originalGrossMinor: head.receiptGross,
          refundedGrossMinor:
            doc?.refundedGrossAmountCents ??
            (typeof payload.amountCents === "number"
              ? payload.amountCents
              : null),
          refundedNetMinor:
            doc?.refundedNetAmountCents ??
            (typeof payload.netCents === "number" ? payload.netCents : null),
          refundedVatMinor:
            doc?.refundedVatAmountCents ??
            (typeof payload.taxCents === "number" ? payload.taxCents : null),
          financialCalculationVersion: head.financialCalculationVersion ?? null,
          cumulativeRefundedGrossMinor:
            doc?.cumulativeRefundedGrossAmountCentsAsOfEvent ?? null,
          remainingGrossMinor:
            doc?.remainingGrossAmountCentsAsOfEvent ?? null,
          estimatedOrderGrossMinor: null,
          paymentMethod: payMethod,
          originDeviceId: originId,
          originDeviceName: originId
            ? deviceNameById.get(originId) || null
            : null,
          executionDeviceId: execId,
          executionDeviceName: execId
            ? deviceNameById.get(execId) || null
            : null,
          actor: optionalString(row.actor) || doc?.actorId || null,
          employeeId:
            doc?.employeeId ?? optionalString(payload.actorEmployeeId) ?? null,
          employeeName:
            doc?.employeeName ??
            optionalString(payload.actorEmployeeName) ??
            null,
          currency: head.receiptCurrency || finance.currency,
          status:
            classification === "full"
              ? "fully_refunded"
              : classification === "partial"
                ? "partially_refunded"
                : "refunded",
          financialApplicable: true,
          providerPayoutStatus:
            optionalString(payload.payoutStatus) ||
            doc?.providerPayoutStatus ||
            null,
          originalSoldAt: toIso(row.receiptSoldAt),
        });
      }
    }
  }

  if (eventKind === "all" || eventKind === "unpaid_cancellation") {
    const cancelRows = await db
      .select({
        id: posOrders.id,
        localOrderId: posOrders.localOrderId,
        status: posOrders.status,
        totalCents: posOrders.totalCents,
        currency: posOrders.currency,
        soldAt: posOrders.soldAt,
        updatedAt: posOrders.updatedAt,
        deviceId: posOrders.deviceId,
        paymentStatus: posOrders.paymentStatus,
        platform: posOrders.platform,
        customerNote: posOrders.customerNote,
        deviceName: devices.name,
        stationCode: devices.stationCode,
      })
      .from(posOrders)
      .innerJoin(devices, eq(posOrders.deviceId, devices.id))
      .where(
        and(
          eq(posOrders.orgId, input.orgId),
          deviceScope,
          sqlInReportWindow(posOrders.soldAt, window),
          sql`lower(coalesce(${posOrders.status}, '')) in ('cancelled', 'canceled')`,
          sql`lower(coalesce(${posOrders.paymentStatus}, '')) is distinct from 'paid'`,
        ),
      )
      .orderBy(desc(posOrders.soldAt), desc(posOrders.id));

    for (const row of cancelRows) {
      const occurredAt = toIso(row.soldAt) || toIso(row.updatedAt);
      if (!occurredAt) continue;
      events.push({
        kind: "unpaid_cancellation",
        eventId: `cancel:${row.id}`,
        occurredAt,
        eventType: "unpaid_cancellation",
        refundClassification: null,
        receiptId: null,
        receiptNumber: null,
        correctionDocumentId: null,
        correctionDisplayReference: null,
        localOrderId: row.localOrderId,
        reason: optionalString(row.customerNote),
        originalGrossMinor: null,
        refundedGrossMinor: null,
        refundedNetMinor: null,
        refundedVatMinor: null,
        cumulativeRefundedGrossMinor: null,
        remainingGrossMinor: null,
        estimatedOrderGrossMinor: row.totalCents,
        paymentMethod: null,
        originDeviceId: row.deviceId,
        originDeviceName: row.deviceName || row.stationCode || null,
        executionDeviceId: row.deviceId,
        executionDeviceName: row.deviceName || row.stationCode || null,
        actor: null,
        employeeId: null,
        employeeName: null,
        currency: row.currency || finance.currency,
        status: "unpaid_cancellation",
        financialApplicable: false,
        providerPayoutStatus: null,
        originalSoldAt: toIso(row.soldAt),
      });
    }
  }

  let filtered = events.filter((row) => matchesSearch(row, search));

  if (refundType !== "all") {
    filtered = filtered.filter(
      (row) =>
        row.kind !== "refund" || row.refundClassification === refundType,
    );
  }
  if (paymentMethod && paymentMethod !== "all") {
    filtered = filtered.filter((row) => {
      if (row.kind === "unpaid_cancellation") return false;
      return String(row.paymentMethod || "")
        .trim()
        .toLowerCase()
        .includes(paymentMethod);
    });
  }
  if (originDeviceId) {
    filtered = filtered.filter((row) => row.originDeviceId === originDeviceId);
  }
  if (executionDeviceId) {
    filtered = filtered.filter(
      (row) => row.executionDeviceId === executionDeviceId,
    );
  }
  if (actorId) {
    filtered = filtered.filter((row) =>
      String(row.actor || "")
        .toLowerCase()
        .includes(actorId.toLowerCase()),
    );
  }

  filtered.sort((a, b) => {
    const t = b.occurredAt.localeCompare(a.occurredAt);
    if (t !== 0) return t;
    return b.eventId.localeCompare(a.eventId);
  });

  const total = filtered.length;
  if (input.exportAll && total > REFUNDS_EXPORT_MAX) {
    throw Object.assign(
      new Error(
        `Export exceeds maximum of ${REFUNDS_EXPORT_MAX} events (${total}). Narrow the filters.`,
      ),
      { code: "export_too_large", statusCode: 400 },
    );
  }

  const pageEvents = filtered.slice(offset, offset + limit);
  const page = Math.floor(offset / limit) + 1;
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  return {
    timezone: windowTimeZone(window),
    period: meta.period,
    from: fromInclusive,
    to: toInclusive,
    summary,
    events: pageEvents,
    pagination: {
      total,
      limit,
      offset,
      page,
      totalPages,
    },
    filterOptions: {
      devices: orgDevices.map((d) => ({
        id: d.id,
        name: d.name || d.stationCode || d.id,
        stationCode: d.stationCode,
      })),
    },
  };
}
