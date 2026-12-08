import { pickOperationalPaymentCurrency } from "@caisty/business-currency";
import { formatDocumentMoney, formatPaymentMethodLabel } from "./formatters";
import {
  buildFinancialSummaryRows,
  buildPaymentMatrixTable,
  buildPeriodBucketTable,
  buildProductStatsTable,
  buildTaxMatrixTable,
  resolveReportsFinance,
  type ExportKv,
  type ExportTable,
  type FinancialExportLabels,
} from "./financialExportSections";
import type { ReportsDocumentInput, ReportsDocumentLabels } from "./types";

export type ReportsPdfKeyValue = ExportKv;

export type ReportsPdfModel = {
  financialSummary: ExportKv[];
  revenueBreakdown: ExportKv[];
  ordersBreakdown: ExportKv[];
  paymentMatrix: ExportTable;
  taxMatrix: ExportTable;
  periodBuckets: ExportTable;
  productStats: ExportTable;
  onlinePaymentSummary: ExportKv[];
  onlineRevenueHeader: ExportKv | null;
  onlinePaymentInfo: string;
  businessTrends: ExportKv[];
  paymentNotice: string;
  taxNotice: string | null;
  financeAvailable: boolean;
};

function toFinanceLabels(labels: ReportsDocumentLabels): FinancialExportLabels {
  return {
    dash: labels.dash,
    originalPosGross: labels.originalPosGross,
    refundedPosGross: labels.refundedPosGross,
    adjustedPosGross: labels.adjustedPosGross,
    onlineRevenue: labels.kpiOnlineRevenue,
    adjustedCombined: labels.adjustedCombined,
    originalReceipts: labels.originalReceipts,
    averageOriginalReceipt: labels.averageOriginalReceipt,
    confirmedRefundEvents: labels.confirmedRefundEvents,
    distinctAffectedReceipts: labels.distinctAffectedReceipts,
    fullyRefundedReceipts: labels.fullyRefundedReceipts,
    partiallyRefundedReceipts: labels.partiallyRefundedReceipts,
    unpaidCanceledOrders: labels.unpaidCanceledOrders,
    paymentMethod: labels.paymentMethod,
    financeOriginal: labels.financeOriginal,
    financeRefunded: labels.financeRefunded,
    financeAdjusted: labels.financeAdjusted,
    paymentCash: labels.paymentCash,
    paymentCard: labels.paymentCard,
    paymentVoucher: labels.paymentVoucher,
    paymentOther: labels.paymentOther,
    paymentUnallocated: labels.paymentUnallocated,
    paymentTotal: labels.paymentTotal,
    taxMetric: labels.taxMetric,
    taxNet: labels.taxNet,
    taxVat: labels.taxVat,
    taxGross: labels.taxGross, // ReportsDocumentLabels.taxGrossRevenue mapped via taxGross field
    // TAX.LEGACY.1a: translated split labels (previously fell back to English).
    taxVatInclusive: labels.taxVatInclusive,
    taxVatLegacy: labels.taxVatLegacy,
    incompleteTax: labels.incompleteTax,
    paymentNotCashDrawer: labels.paymentNotCashDrawer,
    bucket: labels.bucket,
    originalSales: labels.originalSales,
    adjustedNet: labels.adjustedNet,
    adjustedVat: labels.adjustedVat,
    adjustedGross: labels.adjustedGross,
    productName: labels.colProduct,
    sku: labels.colSku,
    qtyOriginal: labels.qtyOriginal,
    qtyRefunded: labels.qtyRefunded,
    qtyAdjusted: labels.qtyAdjusted,
    revenueOriginal: labels.revenueOriginal,
    revenueRefunded: labels.revenueRefunded,
    revenueAdjusted: labels.revenueAdjusted,
    reportingSourceCloud: labels.reportingSourceCloud,
    reportingSourceUnavailable: labels.reportingSourceUnavailable,
    scopeOrganization: labels.scopeOrganization,
    financeUnavailable: labels.financeUnavailable,
  };
}

function isMonthlyPeriod(period: string): boolean {
  return (
    period === "12_months" ||
    period === "this_year" ||
    period === "all_time" ||
    period === "12m" ||
    period === "year" ||
    period === "all"
  );
}

function isHourlyPeriod(
  period: string,
  from?: string,
  to?: string,
): boolean {
  if (period === "today" || period === "yesterday") return true;
  if (period === "custom" && from && to && from === to) return true;
  return false;
}

export function buildReportsPdfModel(
  input: ReportsDocumentInput,
): ReportsPdfModel {
  const { meta, labels, summary } = input;
  const { overview, businessTrends } = summary;
  const currency =
    summary.financialCurrency || overview.currency || meta.currency;
  const { locale } = meta;
  const dash = labels.dash;
  const money = (amount: number, code = currency) =>
    currency ? formatDocumentMoney(amount, code, locale) : dash;
  const financeLabels = toFinanceLabels(labels);
  const finance = resolveReportsFinance(summary);
  // Portal tracks online channel totals authoritatively (confirmed 0 is valid).
  // Unavailable only when finance itself is missing.
  const onlineAvailable = Boolean(finance);

  const financialSummary = buildFinancialSummaryRows({
    finance,
    onlineRevenueMinor: summary.onlineRevenueCents ?? null,
    onlineAvailable,
    labels: financeLabels,
    locale,
  });

  const revenueBreakdown: ExportKv[] = finance
    ? [
        [labels.kpiPosRevenue, money(finance.adjusted.grossMinor)],
        [
          labels.kpiOnlineRevenue,
          onlineAvailable ? money(summary.onlineRevenueCents ?? 0) : dash,
        ],
        [
          labels.kpiTotalRevenue,
          onlineAvailable
            ? money(finance.adjusted.grossMinor + (summary.onlineRevenueCents ?? 0))
            : dash,
        ],
      ]
    : [
        [labels.kpiPosRevenue, dash],
        [labels.kpiOnlineRevenue, dash],
        [labels.kpiTotalRevenue, dash],
      ];

  const ordersBreakdown: ExportKv[] = [
    [labels.kpiAllOrders, String(overview.ordersCount)],
    [labels.kpiPosOrders, String(summary.liveOrdersCount ?? 0)],
    [labels.kpiOnlineOrders, String(summary.onlineOrdersCount ?? 0)],
  ];

  const paymentMatrix = buildPaymentMatrixTable({
    finance,
    labels: financeLabels,
    locale,
  });
  const taxMatrix = buildTaxMatrixTable({
    finance,
    labels: financeLabels,
    locale,
  });
  const periodBuckets = buildPeriodBucketTable({
    finance,
    series: summary.revenueSeries || [],
    labels: financeLabels,
    locale,
    emptyMessage: labels.noData,
  });
  const productStats = buildProductStatsTable({
    finance,
    productReporting: summary.productReporting,
    labels: financeLabels,
    locale,
  });

  const online = summary.onlinePaymentSummary;
  const onlineHasAmounts =
    (online?.cashPaidCents ?? 0) > 0 ||
    (online?.cardPaidCents ?? 0) > 0 ||
    (online?.onlinePaidCents ?? 0) > 0 ||
    (online?.pendingCents ?? 0) > 0;
  const onlineCurrency = pickOperationalPaymentCurrency({
    recordedCurrency: online?.currency,
    fallbackCurrency: currency || meta.currency,
    hasRecordedAmounts: onlineHasAmounts,
  });
  const cashPaid = online?.cashPaidCents ?? 0;
  const cardPaid = online?.cardPaidCents ?? 0;
  const onlinePaid = online?.onlinePaidCents ?? 0;
  const pending = online?.pendingCents ?? 0;
  const paidTotal = cashPaid + cardPaid + onlinePaid;

  const onlinePaymentSummary: ExportKv[] = [
    [labels.onlineCashPaid, money(cashPaid, onlineCurrency)],
    [labels.onlineCardPaid, money(cardPaid, onlineCurrency)],
    [labels.onlinePaidOnline, money(onlinePaid, onlineCurrency)],
    [labels.onlinePending, money(pending, onlineCurrency)],
    [labels.onlinePaidTotal, money(paidTotal, onlineCurrency)],
  ];

  const onlineRevenueHeader: ExportKv | null = onlineAvailable
    ? [labels.kpiOnlineRevenue, money(summary.onlineRevenueCents ?? 0, onlineCurrency)]
    : null;

  const paymentLabels = {
    cash: labels.paymentCash,
    card: labels.paymentCard,
    voucher: labels.paymentVoucher,
    other: labels.paymentOther,
    dash,
  };
  const trendRows: ExportKv[] = [];
  // Peak revenueSeries label is only a calendar day/month when granularity is not hour.
  // On hourly periods API may put "01:00" in bestSalesDay — never export that as a day.
  const hourGrain = isHourlyPeriod(summary.period, summary.from, summary.to);
  const bestDay = businessTrends.bestSalesDay?.trim() || "";
  const looksLikeHour = /^\d{1,2}:\d{2}$/.test(bestDay);
  if (!hourGrain && bestDay && !looksLikeHour) {
    trendRows.push([
      isMonthlyPeriod(summary.period) ? labels.trendBestMonth : labels.trendBestDay,
      bestDay,
    ]);
  }
  if (businessTrends.bestSalesHour?.trim()) {
    trendRows.push([labels.trendBestHour, businessTrends.bestSalesHour.trim()]);
  } else if (hourGrain && looksLikeHour) {
    trendRows.push([labels.trendBestHour, bestDay]);
  }
  if (businessTrends.largestReceiptMinor > 0) {
    trendRows.push([
      labels.trendLargestReceipt,
      money(businessTrends.largestReceiptMinor),
    ]);
  }
  if (businessTrends.mostUsedPayment?.trim()) {
    trendRows.push([
      labels.trendTopPayment,
      formatPaymentMethodLabel(businessTrends.mostUsedPayment, paymentLabels),
    ]);
  }
  if (businessTrends.mostSoldProduct?.trim()) {
    trendRows.push([
      labels.trendTopProduct,
      businessTrends.mostSoldProduct.trim(),
    ]);
  }

  return {
    financialSummary,
    revenueBreakdown,
    ordersBreakdown,
    paymentMatrix,
    taxMatrix,
    periodBuckets,
    productStats,
    onlinePaymentSummary,
    onlineRevenueHeader,
    onlinePaymentInfo: labels.onlineRevenueInfo,
    businessTrends: trendRows,
    paymentNotice: labels.paymentNotCashDrawer,
    taxNotice:
      [
        finance && (finance.incompleteNetVat || finance.adjusted.incompleteNetVat)
          ? labels.incompleteTax
          : null,
        // TAX.LEGACY.1
        finance?.legacyVatPresent ? labels.taxLegacyNotice ?? null : null,
      ]
        .filter(Boolean)
        .join(" ") || null,
    financeAvailable: Boolean(finance),
  };
}
