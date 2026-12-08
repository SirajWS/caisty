import { and, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import { posOrders } from "../db/schema/posSync.js";
import {
  aggregatePaymentSummary,
  orderLinesLookupKey,
  PORTAL_ORDERS_TIMEZONE,
  type OnlinePaymentSummaryCents,
  type PaymentBucket,
} from "./portalOrders.js";
import { asPosQuantity } from "../../../../packages/business-currency/src/index.ts";
import { isProviderOrder } from "./orderSource.js";
import {
  dedupeProviderOrders,
  type ProviderOrderDedupFields,
} from "./dedupeProviderOrders.js";
import {
  attachOperationalOnlineCurrency,
  fetchPortalSalesPeriodStats,
} from "./portalSalesSummary.js";
import {
  loadPosFinancialReportingBundle,
  serializeProductReporting,
} from "./portalFinancialReportingLoad.js";
import {
  asReportWindow,
  enumerateIsoDates,
  enumerateYearMonthKeys,
  parsePortalReportsPeriod,
  REPORTS_TIMEZONE,
  windowTimeZone,
  revenueSeriesGranularityForWindow,
  sqlInReportWindow,
  type PortalReportsPeriod,
  type PortalReportsPeriodResponse,
  type PortalReportsWindow,
  type RevenueSeriesGranularity,
  type SalesPeriodInput,
} from "./portalReportsPeriod.js";

export type { PortalReportsPeriod, PortalReportsPeriodResponse, PortalReportsWindow };
export { parsePortalReportsPeriod };

export type PortalReportsOverview = {
  revenueMinor: number;
  ordersCount: number;
  receiptsCount: number;
  refundsCount: number;
  averageOrderMinor: number;
  vatMinor: number;
  currency: string;
};

export type PortalReportsRevenuePoint = {
  label: string;
  bucketStart: string;
  revenueMinor: number;
  ordersCount: number;
  originalGrossMinor?: number;
  refundedGrossMinor?: number;
  adjustedGrossMinor?: number;
  /** Bucket net/VAT from persisted snapshots; null when incomplete. */
  originalNetMinor?: number | null;
  refundedNetMinor?: number | null;
  adjustedNetMinor?: number | null;
  originalVatMinor?: number | null;
  refundedVatMinor?: number | null;
  adjustedVatMinor?: number | null;
  incompleteNetVat?: boolean;
};

export type PortalReportsHourlyPoint = {
  hour: number;
  revenueMinor: number;
  ordersCount: number;
  originalGrossMinor?: number;
  refundedGrossMinor?: number;
  adjustedGrossMinor?: number;
  originalNetMinor?: number | null;
  refundedNetMinor?: number | null;
  adjustedNetMinor?: number | null;
  originalVatMinor?: number | null;
  refundedVatMinor?: number | null;
  adjustedVatMinor?: number | null;
  incompleteNetVat?: boolean;
};

export type PortalReportsPaymentMethods = {
  cashMinor: number;
  cardMinor: number;
  voucherMinor: number;
  otherMinor: number;
  currency: string;
};

export type PortalReportsTopProduct = {
  productName: string;
  quantity: number;
  revenueMinor: number;
  category: string | null;
};

export type PortalReportsTaxes = {
  netRevenueMinor: number;
  vatMinor: number;
  grossRevenueMinor: number;
  fiscalReceiptsCount: number;
  currency: string;
};

export type PortalReportsBusinessTrends = {
  bestSalesDay: string | null;
  bestSalesHour: string | null;
  largestReceiptMinor: number;
  mostUsedPayment: string | null;
  mostSoldProduct: string | null;
  currency: string;
};

export type PortalReportsSummaryData = {
  timezone: string;
  period: PortalReportsPeriodResponse;
  from?: string;
  to?: string;
  hasSalesData: boolean;
  overview: PortalReportsOverview;
  /** Same split as Dashboard/Orders — from fetchPortalSalesPeriodStats. */
  posRevenueCents: number;
  onlineRevenueCents: number;
  liveOrdersCount: number;
  onlineOrdersCount: number;
  revenueSeries: PortalReportsRevenuePoint[];
  salesByHour: PortalReportsHourlyPoint[];
  paymentMethods: PortalReportsPaymentMethods;
  onlinePaymentSummary: OnlinePaymentSummaryCents & { currency: string };
  topProducts: PortalReportsTopProduct[];
  topEmployees: [];
  taxes: PortalReportsTaxes;
  businessTrends: PortalReportsBusinessTrends;
  mixedCurrency: boolean;
  financialCurrency: string;
  includedTransactionCount: number;
  excludedTransactionCount: number;
  excludedCurrencies: string[];
  hasCurrencyInconsistencies: boolean;
  posFinancial?: import("./portalFinancialReportingLoad.js").PortalPosFinancialSummary;
  productReporting?: import("./portalFinancialReportingLoad.js").PortalProductReporting;
};

function customerDeviceScope(orgId: string, customerId: string) {
  return and(eq(devices.orgId, orgId), eq(devices.customerId, customerId));
}

function orderScope(
  orgId: string,
  customerId: string,
  period: SalesPeriodInput,
) {
  return and(
    eq(posOrders.orgId, orgId),
    customerDeviceScope(orgId, customerId),
    sqlInReportWindow(posOrders.soldAt, asReportWindow(period)),
  );
}

function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function formatBucketLabel(
  bucketStart: string,
  granularity: RevenueSeriesGranularity,
): string {
  const date = new Date(bucketStart);
  if (Number.isNaN(date.getTime())) return bucketStart;
  if (granularity === "hour") {
    return formatHourLabel(date.getUTCHours());
  }
  if (granularity === "month") {
    return date.toISOString().slice(0, 7);
  }
  return date.toISOString().slice(0, 10);
}

function paymentBucketLabel(bucket: PaymentBucket): string {
  switch (bucket) {
    case "cash":
      return "cash";
    case "card":
      return "card";
    case "voucher":
      return "voucher";
    default:
      return "other";
  }
}

function pickMostUsedPayment(summary: ReturnType<typeof aggregatePaymentSummary>): string | null {
  const entries: Array<[PaymentBucket, number]> = [
    ["cash", summary.cashCents],
    ["card", summary.cardCents],
    ["voucher", summary.voucherCents],
    ["other", summary.otherCents],
  ];
  let best: PaymentBucket | null = null;
  let bestValue = 0;
  for (const [bucket, value] of entries) {
    if (value > bestValue) {
      bestValue = value;
      best = bucket;
    }
  }
  return best ? paymentBucketLabel(best) : null;
}

export type ReportOrderAggregateRow = ProviderOrderDedupFields & {
  deviceId: string;
  localOrderId: string;
  currency?: string | null;
};

export type ReportReceiptAggregateRow = {
  deviceId: string;
  localOrderId: string | null;
  orderId: string | null;
  platform: string | null;
  soldAt: Date | string;
  grossCents: number;
  netCents: number;
  taxCents: number;
  status: string | null;
  fiscalStatus: string | null;
  currency?: string | null;
  orderCurrency?: string | null;
};

export type ReportOrderLineAggregateRow = {
  orderId: string;
  productName: string | null;
  quantity: number | string;
  lineTotalCents: number;
  orderCurrency?: string | null;
};

/** Live POS rows + provider winners (central dedupeProviderOrders). */
export function selectReportOrderWinners<T extends ReportOrderAggregateRow>(
  rows: readonly T[],
): T[] {
  const live = rows.filter((row) => !isProviderOrder(row.platform));
  const provider = rows.filter((row) => isProviderOrder(row.platform));
  return [...live, ...dedupeProviderOrders(provider)];
}

export function reportWinnerOrderIds(
  winners: readonly ReportOrderAggregateRow[],
): Set<string> {
  return new Set(winners.map((row) => row.id));
}

export function reportWinnerOrderKeys(
  winners: readonly ReportOrderAggregateRow[],
): Set<string> {
  return new Set(
    winners.map((row) => orderLinesLookupKey(row.deviceId, row.localOrderId)),
  );
}

/** Orphan/live receipts always count; provider receipts only for winner device+order. */
export function receiptIncludedInReportAggregates(
  receipt: Pick<
    ReportReceiptAggregateRow,
    "orderId" | "platform" | "deviceId" | "localOrderId"
  >,
  winnerKeys: Set<string>,
): boolean {
  if (!receipt.orderId) return true;
  if (!isProviderOrder(receipt.platform)) return true;
  if (!receipt.localOrderId) return false;
  return winnerKeys.has(
    orderLinesLookupKey(receipt.deviceId, receipt.localOrderId),
  );
}

export function receiptContributesToKpis(status: string | null | undefined): boolean {
  const normalized = (status ?? "active").trim().toLowerCase();
  return (
    normalized !== "refunded" &&
    normalized !== "partial_refund" &&
    normalized !== "voided"
  );
}

/**
 * Calendar parts of an instant in the reporting timezone. CURRENCY.INTL.1: the
 * organization timezone is passed in; the legacy Europe/Berlin calendar is the
 * default for organizations without one (function names kept for compatibility).
 */
export function getBerlinDateParts(
  value: Date | string,
  timeZone: string = PORTAL_ORDERS_TIMEZONE,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
} {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return { year: 1970, month: 1, day: 1, hour: 0 };
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? "0";
  let hour = Number(read("hour"));
  if (hour === 24) hour = 0;
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    hour,
  };
}

export function berlinHourBucket(value: Date | string, timeZone?: string): number {
  return getBerlinDateParts(value, timeZone).hour;
}

export function berlinDayBucketKey(value: Date | string, timeZone?: string): string {
  const parts = getBerlinDateParts(value, timeZone);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function berlinMonthBucketKey(value: Date | string, timeZone?: string): string {
  const parts = getBerlinDateParts(value, timeZone);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-01`;
}

type SeriesMoneyMovement = {
  grossMinor: number;
  netMinor?: number | null;
  vatMinor?: number | null;
};

type BucketMoney = {
  gross: number;
  net: number;
  vat: number;
  incomplete: boolean;
};

function emptyBucketMoney(): BucketMoney {
  return { gross: 0, net: 0, vat: 0, incomplete: false };
}

function addBucketMoney(
  map: Map<string | number, BucketMoney>,
  key: string | number,
  movement: SeriesMoneyMovement,
) {
  const current = map.get(key) ?? emptyBucketMoney();
  current.gross += movement.grossMinor;
  if (movement.netMinor == null || !Number.isFinite(movement.netMinor)) {
    current.incomplete = true;
  } else {
    current.net += movement.netMinor;
  }
  if (movement.vatMinor == null || !Number.isFinite(movement.vatMinor)) {
    current.incomplete = true;
  } else {
    current.vat += movement.vatMinor;
  }
  map.set(key, current);
}

function moneyOrNull(value: number, incomplete: boolean): number | null {
  return incomplete ? null : value;
}

export function buildAdjustedRevenueSeries(input: {
  granularity: RevenueSeriesGranularity;
  original: Array<SeriesMoneyMovement & { soldAt: string }>;
  refunded: Array<SeriesMoneyMovement & { occurredAt: string }>;
  ordersByHour: Map<number, number>;
  ordersByDay: Map<string, number>;
  ordersByMonth: Map<string, number>;
  timeZone?: string;
}): PortalReportsRevenuePoint[] {
  const tz = input.timeZone;
  const originalByHour = new Map<number, BucketMoney>();
  const refundedByHour = new Map<number, BucketMoney>();
  const originalByDay = new Map<string, BucketMoney>();
  const refundedByDay = new Map<string, BucketMoney>();
  const originalByMonth = new Map<string, BucketMoney>();
  const refundedByMonth = new Map<string, BucketMoney>();

  for (const sale of input.original) {
    addBucketMoney(originalByHour, berlinHourBucket(sale.soldAt, tz), sale);
    addBucketMoney(originalByDay, berlinDayBucketKey(sale.soldAt, tz), sale);
    addBucketMoney(originalByMonth, berlinMonthBucketKey(sale.soldAt, tz), sale);
  }
  for (const refund of input.refunded) {
    addBucketMoney(refundedByHour, berlinHourBucket(refund.occurredAt, tz), refund);
    addBucketMoney(refundedByDay, berlinDayBucketKey(refund.occurredAt, tz), refund);
    addBucketMoney(refundedByMonth, berlinMonthBucketKey(refund.occurredAt, tz), refund);
  }

  const point = (
    label: string,
    bucketStart: string,
    original: BucketMoney,
    refunded: BucketMoney,
    ordersCount: number,
  ): PortalReportsRevenuePoint => {
    const incomplete = original.incomplete || refunded.incomplete;
    return {
      label,
      bucketStart,
      originalGrossMinor: original.gross,
      refundedGrossMinor: refunded.gross,
      adjustedGrossMinor: original.gross - refunded.gross,
      revenueMinor: original.gross - refunded.gross,
      ordersCount,
      originalNetMinor: moneyOrNull(original.net, original.incomplete),
      refundedNetMinor: moneyOrNull(refunded.net, refunded.incomplete),
      adjustedNetMinor: moneyOrNull(original.net - refunded.net, incomplete),
      originalVatMinor: moneyOrNull(original.vat, original.incomplete),
      refundedVatMinor: moneyOrNull(refunded.vat, refunded.incomplete),
      adjustedVatMinor: moneyOrNull(original.vat - refunded.vat, incomplete),
      incompleteNetVat: incomplete,
    };
  };

  if (input.granularity === "hour") {
    const hours = [
      ...new Set([
        ...originalByHour.keys(),
        ...refundedByHour.keys(),
        ...input.ordersByHour.keys(),
      ]),
    ].sort((a, b) => a - b);
    return hours.map((hour) =>
      point(
        formatHourLabel(hour),
        new Date(Date.UTC(1970, 0, 1, hour, 0, 0)).toISOString(),
        originalByHour.get(hour) ?? emptyBucketMoney(),
        refundedByHour.get(hour) ?? emptyBucketMoney(),
        input.ordersByHour.get(hour) ?? 0,
      ),
    );
  }
  if (input.granularity === "day") {
    const days = [
      ...new Set([
        ...originalByDay.keys(),
        ...refundedByDay.keys(),
        ...input.ordersByDay.keys(),
      ]),
    ].sort();
    return days.map((day) =>
      point(
        day,
        new Date(`${day}T00:00:00.000Z`).toISOString(),
        originalByDay.get(day) ?? emptyBucketMoney(),
        refundedByDay.get(day) ?? emptyBucketMoney(),
        input.ordersByDay.get(day) ?? 0,
      ),
    );
  }
  const months = [
    ...new Set([
      ...originalByMonth.keys(),
      ...refundedByMonth.keys(),
      ...input.ordersByMonth.keys(),
    ]),
  ].sort();
  return months.map((month) =>
    point(
      month.slice(0, 7),
      new Date(`${month}T00:00:00.000Z`).toISOString(),
      originalByMonth.get(month) ?? emptyBucketMoney(),
      refundedByMonth.get(month) ?? emptyBucketMoney(),
      input.ordersByMonth.get(month) ?? 0,
    ),
  );
}

function incrementCount(map: Map<string | number, number>, key: string | number) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function addAmount(map: Map<string | number, number>, key: string | number, amount: number) {
  map.set(key, (map.get(key) ?? 0) + amount);
}

export function countOrdersByBerlinHour(
  winners: readonly { soldAt: Date | string | null | undefined }[],
  timeZone?: string,
): Map<number, number> {
  const counts = new Map<number, number>();
  for (const row of winners) {
    if (row.soldAt == null) continue;
    incrementCount(counts, berlinHourBucket(row.soldAt, timeZone));
  }
  return counts;
}

export function countOrdersByBerlinDay(
  winners: readonly { soldAt: Date | string | null | undefined }[],
  timeZone?: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of winners) {
    if (row.soldAt == null) continue;
    incrementCount(counts, berlinDayBucketKey(row.soldAt, timeZone));
  }
  return counts;
}

export function countOrdersByBerlinMonth(
  winners: readonly { soldAt: Date | string | null | undefined }[],
  timeZone?: string,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of winners) {
    if (row.soldAt == null) continue;
    incrementCount(counts, berlinMonthBucketKey(row.soldAt, timeZone));
  }
  return counts;
}

export function sumReceiptRevenueByBerlinHour(
  receipts: readonly ReportReceiptAggregateRow[],
  options: { kpiOnly: boolean },
): Map<number, number> {
  const totals = new Map<number, number>();
  for (const row of receipts) {
    if (options.kpiOnly && !receiptContributesToKpis(row.status)) continue;
    addAmount(totals, berlinHourBucket(row.soldAt), row.grossCents);
  }
  return totals;
}

export function sumReceiptRevenueByBerlinDay(
  receipts: readonly ReportReceiptAggregateRow[],
  options: { kpiOnly: boolean },
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of receipts) {
    if (options.kpiOnly && !receiptContributesToKpis(row.status)) continue;
    addAmount(totals, berlinDayBucketKey(row.soldAt), row.grossCents);
  }
  return totals;
}

export function sumReceiptRevenueByBerlinMonth(
  receipts: readonly ReportReceiptAggregateRow[],
  options: { kpiOnly: boolean },
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of receipts) {
    if (options.kpiOnly && !receiptContributesToKpis(row.status)) continue;
    addAmount(totals, berlinMonthBucketKey(row.soldAt), row.grossCents);
  }
  return totals;
}

export function aggregateReportTaxStats(
  receipts: readonly ReportReceiptAggregateRow[],
): {
  net: number;
  vat: number;
  largest: number;
  fiscalCount: number;
} {
  let net = 0;
  let vat = 0;
  let largest = 0;
  let fiscalCount = 0;
  for (const row of receipts) {
    if (!receiptContributesToKpis(row.status)) continue;
    net += row.netCents;
    vat += row.taxCents;
    if (row.grossCents > largest) largest = row.grossCents;
    const fiscal = (row.fiscalStatus ?? "").trim().toLowerCase();
    if (fiscal && fiscal !== "pending") fiscalCount += 1;
  }
  return { net, vat, largest, fiscalCount };
}

export function aggregateTopProductsFromWinnerLines(
  lines: readonly ReportOrderLineAggregateRow[],
  winnerOrderIds: Set<string>,
  limit = 10,
): PortalReportsTopProduct[] {
  const byName = new Map<string, { quantity: number; revenueMinor: number }>();
  for (const line of lines) {
    if (!winnerOrderIds.has(line.orderId)) continue;
    const name = line.productName?.trim() || "—";
    const current = byName.get(name) ?? { quantity: 0, revenueMinor: 0 };
    current.quantity += asPosQuantity(line.quantity);
    current.revenueMinor += line.lineTotalCents;
    byName.set(name, current);
  }
  return [...byName.entries()]
    .map(([productName, stats]) => ({
      productName,
      quantity: stats.quantity,
      revenueMinor: stats.revenueMinor,
      category: null,
    }))
    .sort((a, b) => b.revenueMinor - a.revenueMinor || a.productName.localeCompare(b.productName))
    .slice(0, limit);
}

export function buildRevenueSeriesFromBuckets(input: {
  granularity: RevenueSeriesGranularity;
  revenueByHour: Map<number, number>;
  ordersByHour: Map<number, number>;
  revenueByDay: Map<string, number>;
  ordersByDay: Map<string, number>;
  revenueByMonth: Map<string, number>;
  ordersByMonth: Map<string, number>;
}): PortalReportsRevenuePoint[] {
  const { granularity } = input;
  if (granularity === "hour") {
    const hours = [...new Set([...input.revenueByHour.keys(), ...input.ordersByHour.keys()])].sort(
      (a, b) => a - b,
    );
    return hours.map((hour) => {
      const bucketStart = new Date(Date.UTC(1970, 0, 1, hour, 0, 0)).toISOString();
      return {
        label: formatHourLabel(hour),
        bucketStart,
        revenueMinor: input.revenueByHour.get(hour) ?? 0,
        ordersCount: input.ordersByHour.get(hour) ?? 0,
      };
    });
  }
  if (granularity === "day") {
    const days = [...new Set([...input.revenueByDay.keys(), ...input.ordersByDay.keys()])].sort();
    return days.map((day) => {
      const bucketStart = new Date(`${day}T00:00:00.000Z`).toISOString();
      return {
        label: formatBucketLabel(bucketStart, granularity),
        bucketStart,
        revenueMinor: input.revenueByDay.get(day) ?? 0,
        ordersCount: input.ordersByDay.get(day) ?? 0,
      };
    });
  }
  const months = [...new Set([...input.revenueByMonth.keys(), ...input.ordersByMonth.keys()])].sort();
  return months.map((month) => {
    const bucketStart = new Date(`${month}T00:00:00.000Z`).toISOString();
    return {
      label: formatBucketLabel(bucketStart, granularity),
      bucketStart,
      revenueMinor: input.revenueByMonth.get(month) ?? 0,
      ordersCount: input.ordersByMonth.get(month) ?? 0,
    };
  });
}

export function fillSalesByHour24(
  points: PortalReportsHourlyPoint[],
): PortalReportsHourlyPoint[] {
  const byHour = new Map(points.map((point) => [point.hour, point]));
  const filled: PortalReportsHourlyPoint[] = [];
  for (let hour = 0; hour <= 23; hour++) {
    filled.push(
      byHour.get(hour) ?? {
        hour,
        revenueMinor: 0,
        ordersCount: 0,
      },
    );
  }
  return filled;
}

export function fillCustomRevenueSeries(
  granularity: RevenueSeriesGranularity,
  window: Extract<PortalReportsWindow, { kind: "custom" }>,
  series: PortalReportsRevenuePoint[],
): PortalReportsRevenuePoint[] {
  if (granularity === "hour") {
    const byHour = new Map(
      series.map((point) => [Number.parseInt(point.label.slice(0, 2), 10), point]),
    );
    const filled: PortalReportsRevenuePoint[] = [];
    for (let hour = 0; hour <= 23; hour++) {
      const existing = byHour.get(hour);
      if (existing) {
        filled.push(existing);
        continue;
      }
      filled.push({
        label: formatHourLabel(hour),
        bucketStart: new Date(Date.UTC(1970, 0, 1, hour, 0, 0)).toISOString(),
        revenueMinor: 0,
        ordersCount: 0,
        originalGrossMinor: 0,
        refundedGrossMinor: 0,
        adjustedGrossMinor: 0,
        originalNetMinor: 0,
        refundedNetMinor: 0,
        adjustedNetMinor: 0,
        originalVatMinor: 0,
        refundedVatMinor: 0,
        adjustedVatMinor: 0,
        incompleteNetVat: false,
      });
    }
    return filled;
  }
  if (granularity === "day") {
    const byDay = new Map(series.map((point) => [point.label, point]));
    return enumerateIsoDates(window.from, window.to).map((day) => {
      const existing = byDay.get(day);
      if (existing) return existing;
      const bucketStart = new Date(`${day}T00:00:00.000Z`).toISOString();
      return {
        label: formatBucketLabel(bucketStart, "day"),
        bucketStart,
        revenueMinor: 0,
        ordersCount: 0,
        originalGrossMinor: 0,
        refundedGrossMinor: 0,
        adjustedGrossMinor: 0,
        originalNetMinor: 0,
        refundedNetMinor: 0,
        adjustedNetMinor: 0,
        originalVatMinor: 0,
        refundedVatMinor: 0,
        adjustedVatMinor: 0,
        incompleteNetVat: false,
      };
    });
  }
  const byMonth = new Map(series.map((point) => [point.label, point]));
  return enumerateYearMonthKeys(window.from, window.to).map((monthKey) => {
    const label = monthKey.slice(0, 7);
    const existing = byMonth.get(label);
    if (existing) return existing;
    const bucketStart = new Date(`${monthKey}T00:00:00.000Z`).toISOString();
    return {
      label: formatBucketLabel(bucketStart, "month"),
      bucketStart,
      revenueMinor: 0,
      ordersCount: 0,
      originalGrossMinor: 0,
      refundedGrossMinor: 0,
      adjustedGrossMinor: 0,
      originalNetMinor: 0,
      refundedNetMinor: 0,
      adjustedNetMinor: 0,
      originalVatMinor: 0,
      refundedVatMinor: 0,
      adjustedVatMinor: 0,
      incompleteNetVat: false,
    };
  });
}

export function buildPortalReportsResponse(input: {
  period: PortalReportsPeriodResponse;
  from?: string;
  to?: string;
  /** Organization reporting timezone (legacy Europe/Berlin when unset). */
  timeZone?: string;
  overview: PortalReportsOverview;
  posRevenueCents: number;
  onlineRevenueCents: number;
  liveOrdersCount: number;
  onlineOrdersCount: number;
  revenueSeries: PortalReportsRevenuePoint[];
  salesByHour: PortalReportsHourlyPoint[];
  paymentMethods: PortalReportsPaymentMethods;
  onlinePaymentSummary: OnlinePaymentSummaryCents & { currency: string };
  topProducts: PortalReportsTopProduct[];
  taxes: PortalReportsTaxes;
  businessTrends: PortalReportsBusinessTrends;
  mixedCurrency?: boolean;
  financialCurrency?: string;
  includedTransactionCount?: number;
  excludedTransactionCount?: number;
  excludedCurrencies?: string[];
  hasCurrencyInconsistencies?: boolean;
  posFinancial?: import("./portalFinancialReportingLoad.js").PortalPosFinancialSummary;
  productReporting?: import("./portalFinancialReportingLoad.js").PortalProductReporting;
}): PortalReportsSummaryData {
  const hasSalesData =
    input.overview.ordersCount > 0 ||
    input.overview.receiptsCount > 0 ||
    input.overview.revenueMinor > 0 ||
    input.posRevenueCents > 0 ||
    input.onlineRevenueCents > 0 ||
    Boolean(input.mixedCurrency);

  return {
    timezone: input.timeZone || REPORTS_TIMEZONE,
    period: input.period,
    ...(input.period === "custom"
      ? { from: input.from, to: input.to }
      : {}),
    hasSalesData:
      hasSalesData ||
      Boolean(input.posFinancial?.original.receiptCount) ||
      Boolean(input.posFinancial?.counts.confirmedRefundEventCount),
    mixedCurrency: Boolean(input.mixedCurrency),
    financialCurrency: input.financialCurrency ?? input.overview.currency ?? "",
    includedTransactionCount: input.includedTransactionCount ?? 0,
    excludedTransactionCount: input.excludedTransactionCount ?? 0,
    excludedCurrencies: input.excludedCurrencies ?? [],
    hasCurrencyInconsistencies: Boolean(input.hasCurrencyInconsistencies),
    overview: input.overview,
    posRevenueCents: input.posRevenueCents,
    onlineRevenueCents: input.onlineRevenueCents,
    liveOrdersCount: input.liveOrdersCount,
    onlineOrdersCount: input.onlineOrdersCount,
    revenueSeries: input.revenueSeries,
    salesByHour: input.salesByHour,
    paymentMethods: input.paymentMethods,
    onlinePaymentSummary: input.onlinePaymentSummary,
    topProducts: input.topProducts,
    topEmployees: [],
    taxes: input.taxes,
    businessTrends: input.businessTrends,
    posFinancial: input.posFinancial,
    productReporting: input.productReporting,
  };
}

export async function fetchPortalReportsSummary(input: {
  orgId: string;
  customerId: string;
  period: SalesPeriodInput;
}): Promise<PortalReportsSummaryData> {
  const { orgId, customerId } = input;
  const window = asReportWindow(input.period);
  const period = window;
  const granularity = revenueSeriesGranularityForWindow(window);

  const [periodStats, orderRows, financialBundle] =
    await Promise.all([
      fetchPortalSalesPeriodStats({ orgId, customerId, period }),
      db
        .select({
          id: posOrders.id,
          deviceId: posOrders.deviceId,
          localOrderId: posOrders.localOrderId,
          platform: posOrders.platform,
          providerOrderId: posOrders.providerOrderId,
          status: posOrders.status,
          updatedAt: posOrders.updatedAt,
          soldAt: posOrders.soldAt,
          currency: posOrders.currency,
        })
        .from(posOrders)
        .innerJoin(devices, eq(posOrders.deviceId, devices.id))
        .where(orderScope(orgId, customerId, period)),
      loadPosFinancialReportingBundle({ orgId, customerId, period }),
    ]);
  const posFinancial = financialBundle.finance;
  const productReporting = serializeProductReporting(financialBundle.aggregation);

  const winners = selectReportOrderWinners(orderRows);
  const financialCurrency = periodStats.financialCurrency;

  const mixedCurrency = posFinancial.mixedCurrency || periodStats.mixedCurrency;
  const currency = posFinancial.currency || financialCurrency;
  const ordersCount = periodStats.ordersCount;
  const exclusionTotal =
    posFinancial.exclusions.foreignCurrency +
    posFinancial.exclusions.missingCurrency +
    posFinancial.exclusions.unsupportedCurrency +
    posFinancial.exclusions.invalidFinancial +
    posFinancial.exclusions.inconsistentCurrency;

  const reportTimeZone = windowTimeZone(window);
  const ordersByHour = countOrdersByBerlinHour(winners, reportTimeZone);
  const ordersByDay = countOrdersByBerlinDay(winners, reportTimeZone);
  const ordersByMonth = countOrdersByBerlinMonth(winners, reportTimeZone);

  const revenueSeries = buildAdjustedRevenueSeries({
    granularity,
    original: financialBundle.aggregation.originalMovements,
    refunded: financialBundle.aggregation.refundedMovements,
    ordersByHour,
    ordersByDay,
    ordersByMonth,
    timeZone: reportTimeZone,
  });

  const hourlySeries = buildAdjustedRevenueSeries({
    granularity: "hour",
    original: financialBundle.aggregation.originalMovements,
    refunded: financialBundle.aggregation.refundedMovements,
    ordersByHour,
    ordersByDay,
    ordersByMonth,
    timeZone: reportTimeZone,
  });
  const salesByHour = fillSalesByHour24(
    hourlySeries.map((point) => ({
      hour: Number.parseInt(point.label.slice(0, 2), 10),
      revenueMinor: point.adjustedGrossMinor ?? point.revenueMinor,
      ordersCount: point.ordersCount,
      originalGrossMinor: point.originalGrossMinor,
      refundedGrossMinor: point.refundedGrossMinor,
      adjustedGrossMinor: point.adjustedGrossMinor,
      originalNetMinor: point.originalNetMinor,
      refundedNetMinor: point.refundedNetMinor,
      adjustedNetMinor: point.adjustedNetMinor,
      originalVatMinor: point.originalVatMinor,
      refundedVatMinor: point.refundedVatMinor,
      adjustedVatMinor: point.adjustedVatMinor,
      incompleteNetVat: point.incompleteNetVat,
    })),
  );

  const rankedGroups = [...productReporting.nameGroups].sort(
    (a, b) =>
      b.adjustedGrossMinor - a.adjustedGrossMinor ||
      a.productName.localeCompare(b.productName),
  );
  const topProducts: PortalReportsTopProduct[] = rankedGroups.map((group) => ({
    productName: group.productName,
    quantity: group.adjustedQuantity ?? 0,
    revenueMinor: group.adjustedGrossMinor,
    category: group.skuCount > 1 ? `${group.skuCount} SKUs` : null,
  }));

  const bestSeriesPoint = revenueSeries.reduce<PortalReportsRevenuePoint | null>(
    (best, point) => {
      const value = point.adjustedGrossMinor ?? point.revenueMinor;
      const bestValue = best?.adjustedGrossMinor ?? best?.revenueMinor ?? Number.NEGATIVE_INFINITY;
      if (!best || value > bestValue) return point;
      return best;
    },
    null,
  );
  const bestAdjusted = bestSeriesPoint?.adjustedGrossMinor ?? bestSeriesPoint?.revenueMinor ?? 0;

  const bestHourPoint = salesByHour.reduce<PortalReportsHourlyPoint | null>(
    (best, point) => {
      const value = point.adjustedGrossMinor ?? point.revenueMinor;
      const bestValue = best?.adjustedGrossMinor ?? best?.revenueMinor ?? Number.NEGATIVE_INFINITY;
      if (!best || value > bestValue) return point;
      return best;
    },
    null,
  );
  const bestHourAdjusted =
    bestHourPoint?.adjustedGrossMinor ?? bestHourPoint?.revenueMinor ?? 0;

  const combinedAdjustedMinor =
    posFinancial.adjusted.grossMinor + periodStats.onlineRevenueCents;
  const overview: PortalReportsOverview = {
    revenueMinor: combinedAdjustedMinor,
    ordersCount,
    receiptsCount: posFinancial.original.receiptCount,
    refundsCount: posFinancial.counts.confirmedRefundEventCount,
    averageOrderMinor: posFinancial.averageOriginalReceiptMinor,
    vatMinor: posFinancial.adjusted.vatMinor,
    currency,
  };

  const paymentMethods: PortalReportsPaymentMethods = {
    cashMinor: posFinancial.adjusted.payments.cashMinor,
    cardMinor: posFinancial.adjusted.payments.cardMinor,
    voucherMinor: posFinancial.adjusted.payments.voucherMinor,
    otherMinor: posFinancial.adjusted.payments.otherMinor,
    currency: posFinancial.currency || currency,
  };

  const taxes: PortalReportsTaxes = {
    netRevenueMinor: posFinancial.adjusted.netMinor,
    vatMinor: posFinancial.adjusted.vatMinor,
    grossRevenueMinor: posFinancial.adjusted.grossMinor,
    fiscalReceiptsCount: posFinancial.fiscalReceiptsCount,
    currency: posFinancial.currency || currency,
  };

  const originalPaymentsForTrend = {
    cashCents: posFinancial.original.payments.cashMinor,
    cardCents: posFinancial.original.payments.cardMinor,
    voucherCents: posFinancial.original.payments.voucherMinor,
    otherCents: posFinancial.original.payments.otherMinor,
  };
  const largestOriginal = financialBundle.aggregation.originalMovements.reduce(
    (max, row) => (row.grossMinor > max ? row.grossMinor : max),
    0,
  );

  const businessTrends: PortalReportsBusinessTrends = {
    bestSalesDay: bestAdjusted > 0 ? bestSeriesPoint?.label ?? null : null,
    bestSalesHour:
      bestHourAdjusted > 0 && bestHourPoint
        ? formatHourLabel(bestHourPoint.hour)
        : null,
    largestReceiptMinor: largestOriginal,
    mostUsedPayment: pickMostUsedPayment(originalPaymentsForTrend),
    mostSoldProduct: rankedGroups[0]?.productName ?? null,
    currency: posFinancial.currency || currency,
  };

  const filledSeries =
    window.kind === "custom"
      ? fillCustomRevenueSeries(granularity, window, revenueSeries)
      : revenueSeries;

  return buildPortalReportsResponse({
    timeZone: windowTimeZone(window),
    period: window.period,
    from: window.kind === "custom" ? window.from : undefined,
    to: window.kind === "custom" ? window.to : undefined,
    overview,
    posRevenueCents: posFinancial.adjusted.grossMinor,
    onlineRevenueCents: periodStats.onlineRevenueCents,
    liveOrdersCount: periodStats.liveOrdersCount,
    onlineOrdersCount: periodStats.onlineOrdersCount,
    revenueSeries: filledSeries,
    salesByHour,
    paymentMethods,
    onlinePaymentSummary: attachOperationalOnlineCurrency(
      periodStats.onlinePaymentSummary,
      currency,
    ),
    topProducts,
    taxes,
    businessTrends,
    mixedCurrency,
    financialCurrency: currency,
    includedTransactionCount: periodStats.includedTransactionCount,
    excludedTransactionCount: exclusionTotal,
    excludedCurrencies:
      posFinancial.exclusions.foreignCurrency > 0
        ? periodStats.excludedCurrencies
        : [],
    hasCurrencyInconsistencies:
      posFinancial.exclusions.inconsistentCurrency > 0 ||
      posFinancial.exclusions.invalidFinancial > 0 ||
      posFinancial.exclusions.missingCurrency > 0,
    posFinancial,
    productReporting,
  });
}
