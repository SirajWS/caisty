import { and, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import {
  attachOperationalOnlineCurrency,
  averageOrderMinor,
  fetchPortalSalesPeriodStats,
  fetchPortalTodaySalesStats,
  fetchPosTaxStatsForPeriod,
  PORTAL_ORDERS_TIMEZONE,
  type PortalPosTaxes,
} from "./portalSalesSummary.js";
import { fetchPortalOrdersPage } from "./portalOrdersPage.js";
import {
  loadPosFinancialReportingForPeriod,
  type PortalPosFinancialSummary,
} from "./portalFinancialReportingLoad.js";
import {
  asReportWindow,
  windowTimeZone,
  type SalesPeriodInput,
} from "./portalReportsPeriod.js";
import { loadOrgReportingTimeZone } from "./orgTimezone.js";

export type PortalTodaySalesSummary = {
  todayRevenueCents: number;
  posRevenueCents: number;
  onlineRevenueCents: number;
  ordersToday: number;
  liveOrdersCount: number;
  onlineOrdersCount: number;
  receiptsToday: number;
  refundsCount: number;
  averageOrderMinor: number;
  currency: string;
  mixedCurrency: boolean;
  financialCurrency: string;
  includedTransactionCount: number;
  excludedTransactionCount: number;
  excludedCurrencies: string[];
  hasCurrencyInconsistencies: boolean;
  lastSynchronizationAt: string | null;
  taxes: PortalPosTaxes;
  posFinancial?: PortalPosFinancialSummary;
};

function toIso(value: Date | null | undefined): string | null {
  if (!value) return null;
  return value.toISOString();
}

function maxIso(dates: Array<string | null>): string | null {
  let latest: number | null = null;
  let result: string | null = null;
  for (const iso of dates) {
    if (!iso) continue;
    const ts = new Date(iso).getTime();
    if (Number.isFinite(ts) && (latest === null || ts > latest)) {
      latest = ts;
      result = iso;
    }
  }
  return result;
}

async function fetchLastSynchronizationAt(input: {
  orgId: string;
  customerId: string;
}): Promise<string | null> {
  const scope = and(
    eq(devices.orgId, input.orgId),
    eq(devices.customerId, input.customerId),
  );

  const deviceSyncRows = await db
    .select({
      lastSalesSyncAt: devices.lastSalesSyncAt,
      lastHeartbeatAt: devices.lastHeartbeatAt,
      lastSeenAt: devices.lastSeenAt,
    })
    .from(devices)
    .where(scope);

  return maxIso(
    deviceSyncRows.flatMap((row) => [
      toIso(row.lastSalesSyncAt),
      toIso(row.lastHeartbeatAt),
      toIso(row.lastSeenAt),
    ]),
  );
}

export async function fetchPortalTodaySalesSummary(input: {
  orgId: string;
  customerId: string;
}): Promise<PortalTodaySalesSummary> {
  const timeZone = await loadOrgReportingTimeZone(input.orgId);
  const [stats, lastSynchronizationAt] = await Promise.all([
    fetchPortalTodaySalesStats({ ...input, timeZone }),
    fetchLastSynchronizationAt(input),
  ]);
  const taxes = await fetchPosTaxStatsForPeriod({
    ...input,
    period: { kind: "preset", period: "today", timeZone },
    financialCurrency: stats.financialCurrency,
  });
  return {
    todayRevenueCents: stats.revenueCents,
    posRevenueCents: stats.posRevenueCents,
    onlineRevenueCents: stats.onlineRevenueCents,
    ordersToday: stats.ordersCount,
    liveOrdersCount: stats.liveOrdersCount,
    onlineOrdersCount: stats.onlineOrdersCount,
    receiptsToday: stats.receiptsCount,
    refundsCount: stats.refundsCount,
    averageOrderMinor: averageOrderMinor(
      stats.revenueCents,
      stats.includedTransactionCount,
    ),
    currency: stats.financialCurrency || stats.currency,
    mixedCurrency: stats.mixedCurrency,
    financialCurrency: stats.financialCurrency,
    includedTransactionCount: stats.includedTransactionCount,
    excludedTransactionCount: stats.excludedTransactionCount,
    excludedCurrencies: stats.excludedCurrencies,
    hasCurrencyInconsistencies: stats.hasCurrencyInconsistencies,
    lastSynchronizationAt,
    taxes,
  };
}

const emptyTaxes = (currency: string): PortalPosTaxes => ({
  netRevenueMinor: 0,
  vatMinor: 0,
  grossRevenueMinor: 0,
  fiscalReceiptsCount: 0,
  currency,
});

export function buildPortalDashboardSummaryResponse(
  summary: PortalTodaySalesSummary,
  recentOrders: Awaited<ReturnType<typeof fetchPortalOrdersPage>>["recentOrders"],
  paymentSummary: Awaited<
    ReturnType<typeof fetchPortalTodaySalesStats>
  >["paymentSummary"],
  onlinePaymentSummary: Awaited<
    ReturnType<typeof fetchPortalTodaySalesStats>
  >["onlinePaymentSummary"],
  timeZone: string = PORTAL_ORDERS_TIMEZONE,
) {
  const hasSalesData =
    summary.ordersToday > 0 ||
    summary.receiptsToday > 0 ||
    (summary.posFinancial?.original.receiptCount ?? 0) > 0 ||
    (summary.posFinancial?.refunded.confirmedEventCount ?? 0) > 0;
  return {
    timezone: timeZone,
    period: "today" as const,
    todayRevenueCents: summary.todayRevenueCents,
    posRevenueCents: summary.posRevenueCents,
    onlineRevenueCents: summary.onlineRevenueCents,
    ordersToday: summary.ordersToday,
    liveOrdersCount: summary.liveOrdersCount,
    onlineOrdersCount: summary.onlineOrdersCount,
    receiptsToday: summary.receiptsToday,
    refundsCount: summary.refundsCount,
    averageOrderMinor: summary.averageOrderMinor,
    currency: summary.financialCurrency || summary.currency,
    mixedCurrency: summary.mixedCurrency,
    financialCurrency: summary.financialCurrency,
    includedTransactionCount: summary.includedTransactionCount,
    excludedTransactionCount: summary.excludedTransactionCount,
    excludedCurrencies: summary.excludedCurrencies,
    hasCurrencyInconsistencies: summary.hasCurrencyInconsistencies,
    lastSynchronizationAt: summary.lastSynchronizationAt,
    hasSalesData,
    paymentSummary: {
      ...paymentSummary,
      currency: summary.currency,
    },
    onlinePaymentSummary: attachOperationalOnlineCurrency(
      onlinePaymentSummary,
      summary.currency,
    ),
    taxes: summary.taxes ?? emptyTaxes(summary.financialCurrency || summary.currency),
    posFinancial: summary.posFinancial,
    recentOrders: recentOrders.map((order) => ({
      id: order.id,
      localOrderId: order.localOrderId,
      soldAt: order.soldAt,
      normalizedStatus: order.normalizedStatus,
      statusLabel: order.statusLabel,
      paymentMethod: order.paymentMethod,
      paymentDisplay: order.paymentDisplay,
      amountCents: order.amountCents,
      currency: order.currency,
      receiptId: order.receiptId,
      receiptNumber: order.receiptNumber,
      receiptStatus: order.receiptStatus,
      isProviderOrder: order.isProviderOrder,
      providerName: order.providerName,
    })),
  };
}

export async function fetchPortalDashboardBundle(input: {
  orgId: string;
  customerId: string;
  period?: SalesPeriodInput;
  now?: Date;
}) {
  const period = input.period ?? "today";
  const window = asReportWindow(period);
  const [stats, lastSynchronizationAt, posFinancial] = await Promise.all([
    fetchPortalSalesPeriodStats({
      orgId: input.orgId,
      customerId: input.customerId,
      period: window,
    }),
    fetchLastSynchronizationAt(input),
    loadPosFinancialReportingForPeriod({
      orgId: input.orgId,
      customerId: input.customerId,
      period: window,
      now: input.now,
    }),
  ]);

  const taxes: PortalPosTaxes = {
    netRevenueMinor: posFinancial.adjusted.netMinor,
    vatMinor: posFinancial.adjusted.vatMinor,
    grossRevenueMinor: posFinancial.adjusted.grossMinor,
    fiscalReceiptsCount: posFinancial.fiscalReceiptsCount,
    currency: posFinancial.currency || stats.financialCurrency,
  };

  const summary: PortalTodaySalesSummary = {
    todayRevenueCents: stats.revenueCents,
    posRevenueCents: stats.posRevenueCents,
    onlineRevenueCents: stats.onlineRevenueCents,
    ordersToday: stats.ordersCount,
    liveOrdersCount: stats.liveOrdersCount,
    onlineOrdersCount: stats.onlineOrdersCount,
    receiptsToday: stats.receiptsCount,
    refundsCount: stats.refundsCount,
    averageOrderMinor: averageOrderMinor(
      stats.revenueCents,
      stats.includedTransactionCount,
    ),
    currency: posFinancial.currency || stats.financialCurrency || stats.currency,
    mixedCurrency: stats.mixedCurrency || posFinancial.mixedCurrency,
    financialCurrency: posFinancial.currency || stats.financialCurrency,
    includedTransactionCount: stats.includedTransactionCount,
    excludedTransactionCount:
      posFinancial.exclusions.foreignCurrency +
      posFinancial.exclusions.missingCurrency +
      posFinancial.exclusions.unsupportedCurrency +
      posFinancial.exclusions.inconsistentCurrency +
      posFinancial.exclusions.invalidFinancial,
    excludedCurrencies: stats.excludedCurrencies,
    hasCurrencyInconsistencies:
      stats.hasCurrencyInconsistencies ||
      posFinancial.exclusions.inconsistentCurrency > 0 ||
      posFinancial.exclusions.invalidFinancial > 0 ||
      posFinancial.exclusions.missingCurrency > 0,
    lastSynchronizationAt,
    taxes,
    posFinancial,
  };

  const timeZone = windowTimeZone(window);
  const ordersPage = await fetchPortalOrdersPage({
    ...input,
    periodStats: stats,
    loadPosFinancial: false,
    timeZone,
  });

  return buildPortalDashboardSummaryResponse(
    summary,
    ordersPage.recentOrders,
    stats.paymentSummary,
    stats.onlinePaymentSummary,
    timeZone,
  );
}
