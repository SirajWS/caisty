/**
 * REFUND.4d — organization-scoped POS historical receipt list (device auth).
 * Reuses portal period windows, refunded-sum helpers, and receipt status —
 * not a second financial calculator.
 */

import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import { posReceiptEvents, posReceipts, posSalePayments } from "../db/schema/posSync.js";
import {
  bucketPaymentMethod,
  pickPrimaryPaymentMethod,
  type PaymentBucket,
} from "./portalOrders.js";
import {
  parseCustomReportRange,
  parseIsoCalendarDate,
  parsePortalReportsSummaryQuery,
  PortalReportsQueryError,
  sqlInReportWindow,
  type PortalReportsWindow,
} from "./portalReportsPeriod.js";
import {
  computeRefundableAmountCents,
  computeRefundedAmountCents,
} from "./receiptEventPayload.js";
import {
  computeTotalPages,
  parseReceiptPagination,
} from "./portalReceiptPagination.js";
import { RECEIPT_EVENT_TYPES } from "./receiptEventTypes.js";
import {
  normalizeReceiptStatus,
  RECEIPT_STATUS,
  type ReceiptStatus,
} from "./receiptStatus.js";
import { loadOrgReportingTimeZone } from "./orgTimezone.js";

export const POS_RECEIPT_HISTORY_MAX_PAGE_SIZE = 50;
export const POS_RECEIPT_HISTORY_DEFAULT_PAGE_SIZE = 20;
/** Hard cap on custom range length (calendar days inclusive). */
export const POS_RECEIPT_HISTORY_MAX_RANGE_DAYS = 366;

export type PosReceiptHistoryFinancialStatus =
  | "not_refunded"
  | "partially_refunded"
  | "fully_refunded";

export type PosReceiptHistoryItem = {
  cloudReceiptId: string;
  localReceiptId: string;
  receiptNumber: string | null;
  soldAt: string;
  originDeviceId: string;
  stationCode: string | null;
  deviceName: string | null;
  employeeLabel: string | null;
  paymentMethod: string | null;
  currency: string;
  currencyPrecision: number;
  originalGrossMinor: number;
  originalNetMinor: number | null;
  originalVatMinor: number | null;
  refundedGrossMinor: number;
  refundedNetMinor: number | null;
  refundedVatMinor: number | null;
  remainingGrossMinor: number;
  receiptStatus: ReceiptStatus;
  financialStatus: PosReceiptHistoryFinancialStatus;
  correctionDocumentCount: number;
  financialCalculationVersion: number | null;
};

export type PosReceiptHistoryPage = {
  ok: true;
  scope: "organization";
  timezone: string;
  currency: string | null;
  currencyPrecision: number | null;
  from: string | null;
  to: string | null;
  sort: "newest" | "oldest";
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  receipts: PosReceiptHistoryItem[];
};

export class PosReceiptHistoryQueryError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function parseFinancialStatusFilter(
  raw: string | undefined,
): PosReceiptHistoryFinancialStatus | "all" {
  const value = String(raw || "").trim().toLowerCase();
  if (!value || value === "all") return "all";
  if (value === "not_refunded" || value === "active") return "not_refunded";
  if (value === "partially_refunded" || value === "partial_refund") {
    return "partially_refunded";
  }
  if (value === "fully_refunded" || value === "refunded") return "fully_refunded";
  throw new PosReceiptHistoryQueryError(
    400,
    "invalid_status",
    "status must be not_refunded, partially_refunded, fully_refunded, or all.",
  );
}

function mapDbStatusToFinancial(status: ReceiptStatus): PosReceiptHistoryFinancialStatus {
  if (status === RECEIPT_STATUS.REFUNDED) return "fully_refunded";
  if (status === RECEIPT_STATUS.PARTIAL_REFUND) return "partially_refunded";
  return "not_refunded";
}

function financialStatusToDbStatuses(
  filter: PosReceiptHistoryFinancialStatus | "all",
): ReceiptStatus[] | null {
  if (filter === "all") return null;
  if (filter === "not_refunded") return [RECEIPT_STATUS.ACTIVE];
  if (filter === "partially_refunded") return [RECEIPT_STATUS.PARTIAL_REFUND];
  return [RECEIPT_STATUS.REFUNDED];
}

function parsePaymentBucket(raw: string | undefined): PaymentBucket | "all" {
  const value = String(raw || "").trim().toUpperCase();
  if (!value || value === "ALL") return "all";
  if (value === "CASH") return "cash";
  if (value === "CARD") return "card";
  if (value === "VOUCHER") return "voucher";
  if (value === "OTHER") return "other";
  throw new PosReceiptHistoryQueryError(
    400,
    "invalid_payment_method",
    "paymentMethod must be CASH, CARD, VOUCHER, OTHER, or ALL.",
  );
}

function resolveHistoryWindow(input: {
  from?: string;
  to?: string;
  period?: string;
  timeZone: string;
}): { window: PortalReportsWindow; from: string | null; to: string | null } {
  const fromRaw = String(input.from || "").trim();
  const toRaw = String(input.to || "").trim();
  const periodRaw = String(input.period || "").trim();

  if (fromRaw || toRaw || periodRaw === "custom") {
    const from = parseIsoCalendarDate(fromRaw);
    const to = parseIsoCalendarDate(toRaw || fromRaw);
    if (!from || !to) {
      throw new PosReceiptHistoryQueryError(
        400,
        "invalid_date",
        "from/to must be valid ISO calendar dates (YYYY-MM-DD).",
      );
    }
    try {
      const range = parseCustomReportRange(from, to, new Date(), input.timeZone);
      const start = new Date(`${range.from}T00:00:00.000Z`).getTime();
      const end = new Date(`${range.to}T00:00:00.000Z`).getTime();
      const days = Math.floor((end - start) / 86_400_000) + 1;
      if (days > POS_RECEIPT_HISTORY_MAX_RANGE_DAYS) {
        throw new PosReceiptHistoryQueryError(
          400,
          "range_too_large",
          `Custom date range must be at most ${POS_RECEIPT_HISTORY_MAX_RANGE_DAYS} days.`,
        );
      }
      return {
        window: {
          kind: "custom",
          period: "custom",
          from: range.from,
          to: range.to,
          timeZone: input.timeZone,
        },
        from: range.from,
        to: range.to,
      };
    } catch (err) {
      if (err instanceof PosReceiptHistoryQueryError) throw err;
      if (err instanceof PortalReportsQueryError) {
        throw new PosReceiptHistoryQueryError(err.statusCode, err.code, err.message);
      }
      throw err;
    }
  }

  if (periodRaw) {
    const normalizedPeriod =
      periodRaw === "last_7_days" || periodRaw === "last7"
        ? "7_days"
        : periodRaw === "last_30_days" || periodRaw === "last30"
          ? "30_days"
          : periodRaw;
    try {
      const window = parsePortalReportsSummaryQuery(
        { period: normalizedPeriod },
        new Date(),
        input.timeZone,
      );
      const bounds =
        window.kind === "custom"
          ? { from: window.from, to: window.to }
          : { from: null, to: null };
      return { window, from: bounds.from, to: bounds.to };
    } catch (err) {
      if (err instanceof PortalReportsQueryError) {
        throw new PosReceiptHistoryQueryError(err.statusCode, err.code, err.message);
      }
      throw err;
    }
  }

  // Exact receipt search may omit dates — full org history with page limits.
  return {
    window: parsePortalReportsSummaryQuery({ period: "all_time" }, new Date(), input.timeZone),
    from: null,
    to: null,
  };
}

function currencyPrecisionFor(code: string | null | undefined): number {
  const upper = String(code || "").trim().toUpperCase();
  if (upper === "TND" || upper === "LYD") return 3;
  if (upper === "EUR" || upper === "USD" || upper === "GBP") return 2;
  return 3;
}

export async function fetchPosReceiptHistoryPage(input: {
  orgId: string;
  from?: string;
  to?: string;
  period?: string;
  search?: string;
  status?: string;
  paymentMethod?: string;
  originDeviceId?: string;
  stationCode?: string;
  employeeId?: string;
  page?: string | number;
  pageSize?: string | number;
  sort?: string;
}): Promise<PosReceiptHistoryPage> {
  const orgId = String(input.orgId || "").trim();
  if (!orgId) {
    throw new PosReceiptHistoryQueryError(400, "org_missing", "Organization context missing.");
  }

  const search = String(input.search || "").trim();
  const skipDateWindow =
    Boolean(search) && !input.from && !input.to && !input.period;
  const timeZone = await loadOrgReportingTimeZone(orgId);
  const { window, from, to } = resolveHistoryWindow({
    timeZone,
    from: input.from,
    to: input.to,
    // Exact/partial receipt search without dates must not inherit a default day window.
    period: skipDateWindow ? undefined : input.period || "all_time",
  });

  const financialStatus = parseFinancialStatusFilter(input.status);
  const dbStatuses = financialStatusToDbStatuses(financialStatus);
  const paymentBucket = parsePaymentBucket(input.paymentMethod);
  const originDeviceId = String(input.originDeviceId || "").trim();
  const stationCode = String(input.stationCode || "").trim();
  const employeeId = String(input.employeeId || "").trim();
  const sort: "newest" | "oldest" =
    String(input.sort || "newest").trim().toLowerCase() === "oldest"
      ? "oldest"
      : "newest";

  const pagination = parseReceiptPagination({
    page: input.page,
    pageSize: input.pageSize,
    limit: input.pageSize ?? POS_RECEIPT_HISTORY_DEFAULT_PAGE_SIZE,
  });
  const pageSize = Math.min(
    Math.max(pagination.limit, 1),
    POS_RECEIPT_HISTORY_MAX_PAGE_SIZE,
  );
  const page = pagination.page;
  const offset = (page - 1) * pageSize;

  const clauses: SQL[] = [eq(posReceipts.orgId, orgId)];

  // Date filter on original sale/issuance timestamp (skip for bare receipt search).
  if (!skipDateWindow) {
    clauses.push(sqlInReportWindow(posReceipts.soldAt, window));
  }

  if (dbStatuses) {
    clauses.push(inArray(posReceipts.status, dbStatuses));
  } else {
    // Keep unpaid cancellations / voided rows out of monetary refund lists by default.
    clauses.push(
      inArray(posReceipts.status, [
        RECEIPT_STATUS.ACTIVE,
        RECEIPT_STATUS.PARTIAL_REFUND,
        RECEIPT_STATUS.REFUNDED,
      ]),
    );
  }

  if (search) {
    const uuidLike =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        search,
      );
    clauses.push(
      or(
        ilike(posReceipts.receiptNumber, `%${search}%`),
        ilike(posReceipts.localReceiptId, `%${search}%`),
        ...(uuidLike ? [eq(posReceipts.id, search)] : []),
      )!,
    );
  }

  if (originDeviceId) {
    clauses.push(eq(posReceipts.deviceId, originDeviceId));
  }

  if (stationCode) {
    clauses.push(ilike(devices.stationCode, stationCode));
  }

  const paymentMethodMatch =
    paymentBucket === "cash"
      ? sql`(
          lower(${posSalePayments.method}) = 'cash'
          or lower(${posSalePayments.method}) like '%cash%'
        )`
      : paymentBucket === "card"
        ? sql`(
            lower(${posSalePayments.method}) in ('card', 'credit', 'debit', 'ec', 'girocard')
            or lower(${posSalePayments.method}) like '%card%'
            or lower(${posSalePayments.method}) like '%credit%'
            or lower(${posSalePayments.method}) like '%debit%'
          )`
        : paymentBucket === "voucher"
          ? sql`(
              lower(${posSalePayments.method}) in ('voucher', 'gift')
              or lower(${posSalePayments.method}) like '%voucher%'
              or lower(${posSalePayments.method}) like '%gift%'
            )`
          : paymentBucket === "other"
            ? sql`(
                lower(${posSalePayments.method}) not in ('cash', 'card', 'credit', 'debit', 'ec', 'girocard', 'voucher', 'gift')
                and lower(${posSalePayments.method}) not like '%cash%'
                and lower(${posSalePayments.method}) not like '%card%'
                and lower(${posSalePayments.method}) not like '%credit%'
                and lower(${posSalePayments.method}) not like '%debit%'
                and lower(${posSalePayments.method}) not like '%voucher%'
                and lower(${posSalePayments.method}) not like '%gift%'
              )`
            : null;

  if (paymentMethodMatch) {
    clauses.push(
      sql`exists (
        select 1
        from ${posSalePayments}
        where ${eq(posSalePayments.orgId, orgId)}
          and (
            ${posSalePayments.localReceiptId} = ${posReceipts.localReceiptId}
            or (
              ${posReceipts.localOrderId} is not null
              and ${posSalePayments.localOrderId} = ${posReceipts.localOrderId}
            )
          )
          and ${paymentMethodMatch}
      )`,
    );
  }

  // Employee attribution is only applied when a reliable column exists — skip inventing.
  void employeeId;

  const whereClause = and(...clauses);
  const needsDeviceJoin = Boolean(stationCode);

  const countQuery = needsDeviceJoin
    ? db
        .select({ total: sql<number>`count(*)::int` })
        .from(posReceipts)
        .leftJoin(devices, eq(devices.id, posReceipts.deviceId))
        .where(whereClause)
    : db
        .select({ total: sql<number>`count(*)::int` })
        .from(posReceipts)
        .where(whereClause);

  const [countRow] = await countQuery;

  const total = Number(countRow?.total || 0);
  const totalPages = computeTotalPages(total, pageSize);

  const rowsQuery = db
    .select({
      id: posReceipts.id,
      localReceiptId: posReceipts.localReceiptId,
      localOrderId: posReceipts.localOrderId,
      receiptNumber: posReceipts.receiptNumber,
      soldAt: posReceipts.soldAt,
      deviceId: posReceipts.deviceId,
      currency: posReceipts.currency,
      netCents: posReceipts.netCents,
      taxCents: posReceipts.taxCents,
      grossCents: posReceipts.grossCents,
      status: posReceipts.status,
      financialCalculationVersion: posReceipts.financialCalculationVersion,
      stationCode: devices.stationCode,
      deviceName: devices.name,
    })
    .from(posReceipts)
    .leftJoin(devices, eq(devices.id, posReceipts.deviceId))
    .where(whereClause);

  const rows =
    sort === "oldest"
      ? await rowsQuery
          .orderBy(asc(posReceipts.soldAt), asc(posReceipts.id))
          .limit(pageSize)
          .offset(offset)
      : await rowsQuery
          .orderBy(desc(posReceipts.soldAt), desc(posReceipts.id))
          .limit(pageSize)
          .offset(offset);

  const receiptIds = rows.map((row) => row.id);
  const localReceiptIds = rows
    .map((row) => row.localReceiptId)
    .filter((id): id is string => Boolean(id));
  const localOrderIds = rows
    .map((row) => row.localOrderId)
    .filter((id): id is string => Boolean(id));
  const eventsByReceipt = new Map<string, Array<{ eventType: string; payload: unknown; actor?: string | null }>>();
  const paymentsByLocalReceipt = new Map<
    string,
    Array<{ method: string | null; amountCents: number }>
  >();
  const paymentsByLocalOrder = new Map<
    string,
    Array<{ method: string | null; amountCents: number }>
  >();

  if (receiptIds.length) {
    const events = await db
      .select({
        receiptId: posReceiptEvents.receiptId,
        eventType: posReceiptEvents.eventType,
        payload: posReceiptEvents.payload,
        actor: posReceiptEvents.actor,
      })
      .from(posReceiptEvents)
      .where(
        and(
          eq(posReceiptEvents.orgId, orgId),
          inArray(posReceiptEvents.receiptId, receiptIds),
        ),
      );

    for (const event of events) {
      const list = eventsByReceipt.get(event.receiptId) || [];
      list.push({ eventType: event.eventType, payload: event.payload, actor: event.actor });
      eventsByReceipt.set(event.receiptId, list);
    }

    const paymentClauses: SQL[] = [eq(posSalePayments.orgId, orgId)];
    const idMatches: SQL[] = [];
    if (localReceiptIds.length) {
      idMatches.push(inArray(posSalePayments.localReceiptId, localReceiptIds));
    }
    if (localOrderIds.length) {
      idMatches.push(inArray(posSalePayments.localOrderId, localOrderIds));
    }
    if (idMatches.length) {
      paymentClauses.push(or(...idMatches)!);
      const payments = await db
        .select({
          localReceiptId: posSalePayments.localReceiptId,
          localOrderId: posSalePayments.localOrderId,
          method: posSalePayments.method,
          amountCents: posSalePayments.amountCents,
        })
        .from(posSalePayments)
        .where(and(...paymentClauses));

      for (const payment of payments) {
        const entry = {
          method: payment.method,
          amountCents: payment.amountCents,
        };
        if (payment.localReceiptId) {
          const list = paymentsByLocalReceipt.get(payment.localReceiptId) || [];
          list.push(entry);
          paymentsByLocalReceipt.set(payment.localReceiptId, list);
        }
        if (payment.localOrderId) {
          const list = paymentsByLocalOrder.get(payment.localOrderId) || [];
          list.push(entry);
          paymentsByLocalOrder.set(payment.localOrderId, list);
        }
      }
    }
  }

  const receipts: PosReceiptHistoryItem[] = rows.map((row) => {
    const events = eventsByReceipt.get(row.id) || [];
    const refundedGrossMinor = computeRefundedAmountCents(events);
    const remainingGrossMinor = computeRefundableAmountCents(
      row.grossCents,
      refundedGrossMinor,
    );
    const status = normalizeReceiptStatus(row.status);
    const payments =
      paymentsByLocalReceipt.get(row.localReceiptId) ||
      (row.localOrderId ? paymentsByLocalOrder.get(row.localOrderId) : null) ||
      [];
    const paymentMethod = pickPrimaryPaymentMethod(
      payments
        .map((p) => String(p.method || "").trim())
        .filter(Boolean),
    );

    let correctionDocumentCount = 0;
    for (const event of events) {
      const type = String(event.eventType || "");
      if (
        type === RECEIPT_EVENT_TYPES.REFUND ||
        type === RECEIPT_EVENT_TYPES.PARTIAL_REFUND
      ) {
        correctionDocumentCount += 1;
      }
    }

    return {
      cloudReceiptId: row.id,
      localReceiptId: row.localReceiptId,
      receiptNumber: row.receiptNumber,
      soldAt: row.soldAt.toISOString(),
      originDeviceId: row.deviceId,
      stationCode: row.stationCode ?? null,
      deviceName: row.deviceName ?? null,
      // EMP.SALES.1 — original seller from the Cloud-verified `created` event;
      // null means not recorded (never inferred from the station or a refund).
      employeeLabel:
        events
          .find((e) => e.eventType === RECEIPT_EVENT_TYPES.CREATED)
          ?.actor?.trim() || null,
      paymentMethod: paymentMethod
        ? bucketPaymentMethod(paymentMethod).toUpperCase()
        : null,
      currency: row.currency,
      currencyPrecision: currencyPrecisionFor(row.currency),
      originalGrossMinor: row.grossCents,
      originalNetMinor: row.netCents,
      originalVatMinor: row.taxCents,
      refundedGrossMinor,
      refundedNetMinor: null,
      refundedVatMinor: null,
      remainingGrossMinor,
      receiptStatus: status,
      financialStatus: mapDbStatusToFinancial(status),
      correctionDocumentCount,
      financialCalculationVersion: row.financialCalculationVersion ?? null,
    };
  });

  const currency =
    receipts.find((r) => r.currency)?.currency ||
    (rows[0]?.currency ?? null);

  return {
    ok: true,
    scope: "organization",
    timezone: timeZone,
    currency,
    currencyPrecision: currency ? currencyPrecisionFor(currency) : null,
    from,
    to,
    sort,
    page,
    pageSize,
    total,
    totalPages,
    receipts,
  };
}
