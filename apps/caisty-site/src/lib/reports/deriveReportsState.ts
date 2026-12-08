import { formatMinorUnits } from "../money/formatMinorUnits";
import { pickOperationalPaymentCurrency } from "@caisty/business-currency";
import {
  financialCurrencyScope,
  formatTemplate,
} from "../portal/financialCurrencyScope";
import { readPortalPosFinancial } from "../portal/posFinancial";
import { hasLegacyVat, vatCalculationSplit, vatSplitLabel } from "./vatCalculationSplit";
import { derivePosPaymentBreakdown } from "../portal/derivePosPaymentBreakdown";
import {
  deriveOnlinePaymentCards,
  deriveOnlineRevenueHeader,
  derivePosPaymentCards,
} from "../portal/derivePaymentSummaryCards";
import type {
  DeriveReportsInput,
  HourlyBar,
  ReportExportAction,
  ReportsDerivedState,
  ReportsKpi,
  RevenueSeriesGranularity,
  RevenueTimeRange,
  TaxCard,
  TopProductRow,
  TrendCard,
} from "./types";
import { normalizeSalesByHour } from "./salesByHour";
import {
  customChartGranularity,
  type ReportsPeriodId,
} from "./reportsPeriod";

// POS Sales amounts are ISO 4217 minor units (Cent for EUR, Millime for TND).
function formatMoney(minor: number, currency: string, locale: string): string {
  return formatMinorUnits(minor, currency, locale);
}

function waitingKpi(id: string, label: string, hint: string, dash: string): ReportsKpi {
  return { id, label, value: dash, hint };
}

function reportsScope(summary: DeriveReportsInput["data"]["reportsSummary"]) {
  return financialCurrencyScope({
    financialCurrency: summary?.financialCurrency || summary?.overview.currency,
    mixedCurrency: summary?.mixedCurrency,
    excludedTransactionCount: summary?.excludedTransactionCount,
    hasCurrencyInconsistencies: summary?.hasCurrencyInconsistencies,
    posFinancial: summary?.posFinancial,
  });
}

function mapPeriodToChartRange(period: ReportsPeriodId): RevenueTimeRange {
  switch (period) {
    case "today":
    case "yesterday":
      return "today";
    case "7d":
    case "week":
      return "7d";
    case "30d":
    case "month":
    case "custom":
      return "30d";
    case "12m":
    case "year":
      return "12m";
    case "all":
      return "all";
  }
}

function mapPeriodToGranularity(
  period: ReportsPeriodId,
  from?: string,
  to?: string,
): RevenueSeriesGranularity {
  if (period === "custom" && from && to) {
    return customChartGranularity(from, to);
  }
  switch (period) {
    case "today":
    case "yesterday":
      return "hour";
    case "12m":
    case "year":
    case "all":
      return "month";
    default:
      return "day";
  }
}

function granularityFromData(data: DeriveReportsInput["data"]): RevenueSeriesGranularity {
  const from = data.applied?.period === "custom" ? data.applied.from : undefined;
  const to = data.applied?.period === "custom" ? data.applied.to : undefined;
  return mapPeriodToGranularity(data.period, from, to);
}

function formatPaymentTrendLabel(
  method: string | null | undefined,
  t: DeriveReportsInput["t"],
): string {
  if (!method?.trim()) return "—";
  const m = method.trim().toLowerCase();
  if (m === "cash" || m.includes("cash")) return t.reports.paymentCash;
  if (
    m === "card" ||
    m.includes("card") ||
    m === "credit" ||
    m === "debit"
  ) {
    return t.reports.paymentCard;
  }
  if (m === "voucher" || m.includes("voucher") || m.includes("gift")) {
    return t.reports.paymentVoucher;
  }
  return t.reports.paymentOther;
}

function paymentTone(amountMinor: number): TaxCard["tone"] {
  return amountMinor > 0 ? "ok" : "unknown";
}

function deriveOverview(input: DeriveReportsInput): ReportsKpi[] {
  const r = input.t.reports;
  const dash = input.t.labels.dash;
  const hint = r.waitingPosSync;
  const summary = input.data.reportsSummary;

  if (!summary?.hasSalesData) {
    return [
      waitingKpi("revenue", r.kpiRevenue, hint, dash),
      waitingKpi("orders", r.kpiOrders, hint, dash),
      waitingKpi("receipts", r.kpiReceipts, hint, dash),
      waitingKpi("refunds", r.kpiRefunds, hint, dash),
      waitingKpi("avg_order", r.kpiAvgOrder, hint, dash),
      waitingKpi("vat", r.kpiVat, hint, dash),
    ];
  }

  const { overview } = summary;
  const scope = reportsScope(summary);
  const currency = scope.financialCurrency || overview.currency || "";
  const unavailableHint = !scope.showMoney
    ? r.financialTotalsUnavailable
    : undefined;
  const averageHint =
    scope.showMoney && scope.showExclusionBanner
      ? formatTemplate(r.activeCurrencyAverageHint, { currency })
      : undefined;

  return [
    {
      id: "revenue",
      label: r.kpiCombinedRevenue,
      value: scope.showMoney && readPortalPosFinancial(summary.posFinancial)
        ? formatMoney(overview.revenueMinor, currency, input.locale)
        : dash,
      hint:
        unavailableHint ??
        (!readPortalPosFinancial(summary.posFinancial)
          ? input.t.dashboard.live.posFinancialUnavailable
          : undefined),
    },
    {
      id: "orders",
      label: r.kpiOrders,
      value: String(overview.ordersCount),
    },
    {
      id: "receipts",
      label: r.kpiReceipts,
      value: String(overview.receiptsCount),
    },
    {
      id: "refunds",
      label: r.kpiRefunds,
      value: String(overview.refundsCount),
    },
    {
      id: "avg_order",
      label: r.kpiAvgOrder,
      value: scope.showMoney && readPortalPosFinancial(summary.posFinancial)
        ? formatMoney(overview.averageOrderMinor, currency, input.locale)
        : dash,
      hint:
        unavailableHint ??
        (!readPortalPosFinancial(summary.posFinancial)
          ? input.t.dashboard.live.posFinancialUnavailable
          : averageHint),
    },
    {
      id: "vat",
      label: r.kpiVat,
      value: scope.showMoney && readPortalPosFinancial(summary.posFinancial)
        ? formatMoney(overview.vatMinor, currency, input.locale)
        : dash,
      hint:
        unavailableHint ??
        (!readPortalPosFinancial(summary.posFinancial)
          ? input.t.dashboard.live.posFinancialUnavailable
          : undefined),
    },
  ];
}

function deriveRevenueBreakdown(input: DeriveReportsInput): ReportsKpi[] {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const hint = o.waitingPosSyncShort;
  const summary = input.data.reportsSummary;

  if (!summary?.hasSalesData) {
    return [
      waitingKpi("original_pos", o.kpiOriginalPosRevenue, hint, dash),
      waitingKpi("pos_refunds", o.kpiConfirmedRefunds, hint, dash),
      waitingKpi("adjusted_pos", o.kpiAdjustedPosRevenue, hint, dash),
      waitingKpi("online_revenue", o.kpiOnlineRevenue, hint, dash),
      waitingKpi("adjusted_combined", o.kpiAdjustedCombined, hint, dash),
    ];
  }

  const scope = reportsScope(summary);
  const currency =
    scope.financialCurrency ||
    summary.paymentMethods.currency ||
    summary.overview.currency ||
    "";
  const finance = readPortalPosFinancial(summary.posFinancial);
  const moneyHint = !scope.showMoney
    ? input.t.reports.financialTotalsUnavailable
    : !finance
      ? input.t.dashboard.live.posFinancialUnavailable
      : undefined;
  const onlineMinor = summary.onlineRevenueCents ?? 0;
  const showPos = Boolean(scope.showMoney && finance);

  return [
    {
      id: "original_pos",
      label: o.kpiOriginalPosRevenue,
      value: showPos && finance
        ? formatMoney(finance.original.grossMinor, currency, input.locale)
        : dash,
      hint: moneyHint,
    },
    {
      id: "pos_refunds",
      label: o.kpiConfirmedRefunds,
      value: showPos && finance
        ? formatMoney(finance.refunded.grossMinor, currency, input.locale)
        : dash,
      hint: moneyHint,
    },
    {
      id: "adjusted_pos",
      label: o.kpiAdjustedPosRevenue,
      value: showPos && finance
        ? formatMoney(finance.adjusted.grossMinor, currency, input.locale)
        : dash,
      hint: moneyHint,
    },
    {
      id: "online_revenue",
      label: o.kpiOnlineRevenue,
      value: scope.showMoney
        ? formatMoney(onlineMinor, currency, input.locale)
        : dash,
      hint: moneyHint,
    },
    {
      id: "adjusted_combined",
      label: o.kpiAdjustedCombined,
      value: showPos && finance
        ? formatMoney(finance.adjusted.grossMinor + onlineMinor, currency, input.locale)
        : dash,
      hint: moneyHint,
    },
  ];
}

function deriveOrderBreakdown(input: DeriveReportsInput): ReportsKpi[] {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const hint = o.waitingPosSyncShort;
  const summary = input.data.reportsSummary;

  if (!summary?.hasSalesData) {
    return [
      waitingKpi("all_orders", o.kpiAllOrders, hint, dash),
      waitingKpi("pos_orders", o.kpiPosOrders, hint, dash),
      waitingKpi("online_orders", o.kpiOnlineOrders, hint, dash),
    ];
  }

  return [
    {
      id: "all_orders",
      label: o.kpiAllOrders,
      value: String(summary.overview.ordersCount),
    },
    {
      id: "pos_orders",
      label: o.kpiPosOrders,
      value: String(summary.liveOrdersCount),
    },
    {
      id: "online_orders",
      label: o.kpiOnlineOrders,
      value: String(summary.onlineOrdersCount),
    },
  ];
}

function derivePosPayments(input: DeriveReportsInput) {
  const o = input.t.orders;
  const summary = input.data.reportsSummary;
  const hasData = Boolean(summary?.hasSalesData);
  const methods = summary?.paymentMethods;

  return derivePosPaymentCards({
    summary: methods
      ? {
          cashCents: methods.cashMinor,
          cardCents: methods.cardMinor,
          voucherCents: methods.voucherMinor,
          otherCents: methods.otherMinor,
          currency: methods.currency || summary?.overview.currency || "",
        }
      : null,
    fallbackCurrency: summary?.overview.currency || "",
    labels: {
      paymentCash: o.paymentCash,
      paymentCard: o.paymentCard,
      paymentVoucher: o.paymentVoucher,
      paymentOther: o.paymentOther,
    },
    locale: input.locale,
    dash: input.t.labels.dash,
    hasData,
  });
}

function deriveOnlinePayments(input: DeriveReportsInput) {
  const o = input.t.orders;
  const summary = input.data.reportsSummary;
  const hasData = Boolean(summary?.hasSalesData);

  return deriveOnlinePaymentCards({
    summary: summary?.onlinePaymentSummary,
    fallbackCurrency:
      summary?.overview.currency || summary?.paymentMethods.currency || "",
    labels: {
      onlineCashPaid: o.onlineCashPaid,
      onlineCardPaid: o.onlineCardPaid,
      onlinePaidOnline: o.onlinePaidOnline,
      onlinePending: o.onlinePending,
      onlinePaidTotal: o.onlinePaidTotal,
    },
    locale: input.locale,
    dash: input.t.labels.dash,
    hasData,
  });
}

function deriveOnlineRevenueHeaderState(input: DeriveReportsInput) {
  const o = input.t.orders;
  const summary = input.data.reportsSummary;
  const hasData = Boolean(summary?.hasSalesData);
  const currency = pickOperationalPaymentCurrency({
    recordedCurrency: summary?.onlinePaymentSummary.currency,
    fallbackCurrency: summary?.overview.currency,
    hasRecordedAmounts: (summary?.onlineRevenueCents ?? 0) > 0,
  });

  return deriveOnlineRevenueHeader({
    onlineRevenueCents: summary?.onlineRevenueCents ?? 0,
    currency,
    labels: {
      kpiOnlineRevenue: o.kpiOnlineRevenue,
      kpiOnlineRevenueInfo: o.kpiOnlineRevenueInfo,
    },
    locale: input.locale,
    dash: input.t.labels.dash,
    hasData,
  });
}

function deriveHourlyBars(input: DeriveReportsInput): HourlyBar[] {
  const summary = input.data.reportsSummary;
  const r = input.t.reports;

  if (!summary?.hasSalesData) {
    return normalizeSalesByHour([]).map((point) => ({
      hour: String(point.hour).padStart(2, "0"),
      value: null,
    }));
  }

  const currency =
    reportsScope(summary).financialCurrency || summary.overview.currency || "";

  const financeOk = Boolean(readPortalPosFinancial(summary.posFinancial));
  return normalizeSalesByHour(summary.salesByHour).map((point) => {
    const hour = String(point.hour).padStart(2, "0");
    const adjusted = point.adjustedGrossMinor ?? point.revenueMinor;
    const original = point.originalGrossMinor ?? 0;
    const refunded = point.refundedGrossMinor ?? 0;
    const active = original !== 0 || refunded !== 0 || adjusted !== 0;
    if (!financeOk || !active) {
      return { hour, value: null };
    }
    return {
      hour,
      value: adjusted,
      tooltip: `${hour}:00 · ${r.chartLegendOriginal} ${formatMoney(original, currency, input.locale)} · ${r.chartLegendRefunded} ${formatMoney(refunded, currency, input.locale)} · ${r.chartLegendAdjusted} ${formatMoney(adjusted, currency, input.locale)}`,
    };
  });
}

function qtyOrDash(value: number | null | undefined, dash: string): string {
  return value == null ? dash : String(value);
}

function productShare(amount: number, total: number, dash: string): string {
  if (!(total > 0) || amount < 0) return dash;
  return `${Math.round((amount / total) * 100)}%`;
}

function deriveTopProducts(input: DeriveReportsInput): {
  groups: TopProductRow[];
  skus: TopProductRow[];
} {
  const summary = input.data.reportsSummary;
  const dash = input.t.labels.dash;
  if (!summary?.hasSalesData) return { groups: [], skus: [] };

  const scope = reportsScope(summary);
  const currency = scope.financialCurrency || summary.overview.currency || "";
  const showMoney = scope.showMoney && Boolean(readPortalPosFinancial(summary.posFinancial));
  const reporting = summary.productReporting;
  const money = (minor: number) =>
    showMoney ? formatMoney(minor, currency, input.locale) : dash;

  if (reporting) {
    const ranked = [...reporting.nameGroups].sort(
      (a, b) =>
        b.adjustedGrossMinor - a.adjustedGrossMinor ||
        a.productName.localeCompare(b.productName),
    );
    const totalAdjusted =
      ranked.reduce((sum, row) => sum + row.adjustedGrossMinor, 0) +
      reporting.unattributedAdjustedGrossMinor;
    const groups: TopProductRow[] = ranked.map((group, index) => ({
      id: `group-${index}`,
      rank: index + 1,
      name: group.productName,
      quantity: qtyOrDash(group.adjustedQuantity, dash),
      revenue: money(group.adjustedGrossMinor),
      share: productShare(group.adjustedGrossMinor, totalAdjusted, dash),
      originalQuantity: qtyOrDash(group.originalQuantity, dash),
      refundedQuantity: qtyOrDash(group.refundedQuantity, dash),
      adjustedQuantity: qtyOrDash(group.adjustedQuantity, dash),
      originalRevenue: money(group.originalGrossMinor),
      refundedRevenue: money(group.refundedGrossMinor),
      adjustedRevenue: money(group.adjustedGrossMinor),
      skuCount: group.skuCount,
      identityHint:
        group.skuCount > 1 ? `${group.skuCount} SKUs` : undefined,
    }));
    if (
      reporting.unattributedOriginalGrossMinor !== 0 ||
      reporting.unattributedRefundedGrossMinor !== 0 ||
      reporting.unattributedAdjustedGrossMinor !== 0
    ) {
      groups.push({
        id: "unattributed",
        rank: groups.length + 1,
        name: input.t.reports.unattributedRefunds,
        quantity: dash,
        revenue: money(reporting.unattributedAdjustedGrossMinor),
        share: productShare(
          reporting.unattributedAdjustedGrossMinor,
          totalAdjusted,
          dash,
        ),
        originalQuantity: dash,
        refundedQuantity: dash,
        adjustedQuantity: dash,
        originalRevenue: money(reporting.unattributedOriginalGrossMinor),
        refundedRevenue: money(reporting.unattributedRefundedGrossMinor),
        adjustedRevenue: money(reporting.unattributedAdjustedGrossMinor),
      });
    }
    const skus: TopProductRow[] = [...reporting.products]
      .sort(
        (a, b) =>
          b.adjustedGrossMinor - a.adjustedGrossMinor ||
          a.productName.localeCompare(b.productName) ||
          (a.sku ?? "").localeCompare(b.sku ?? ""),
      )
      .map((row, index) => ({
        id: row.productKey || `sku-${index}`,
        rank: index + 1,
        name: row.productName,
        quantity: qtyOrDash(row.adjustedQuantity, dash),
        revenue: money(row.adjustedGrossMinor),
        share: productShare(row.adjustedGrossMinor, totalAdjusted, dash),
        originalQuantity: qtyOrDash(row.originalQuantity, dash),
        refundedQuantity: qtyOrDash(row.refundedQuantity, dash),
        adjustedQuantity: qtyOrDash(row.adjustedQuantity, dash),
        originalRevenue: money(row.originalGrossMinor),
        refundedRevenue: money(row.refundedGrossMinor),
        adjustedRevenue: money(row.adjustedGrossMinor),
        sku: row.sku ?? undefined,
      }));
    return { groups, skus };
  }

  const totalRevenue = summary.topProducts.reduce(
    (sum, product) => sum + product.revenueMinor,
    0,
  );
  return {
    groups: summary.topProducts.map((product, index) => ({
      id: `product-${index}`,
      rank: index + 1,
      name: product.productName,
      quantity: String(product.quantity),
      revenue: money(product.revenueMinor),
      share: productShare(product.revenueMinor, totalRevenue, dash),
      originalQuantity: String(product.quantity),
      refundedQuantity: dash,
      adjustedQuantity: String(product.quantity),
      originalRevenue: money(product.revenueMinor),
      refundedRevenue: money(0),
      adjustedRevenue: money(product.revenueMinor),
      identityHint: product.category ?? undefined,
    })),
    skus: [],
  };
}

function deriveTaxes(input: DeriveReportsInput): TaxCard[] {
  const r = input.t.reports;
  const waiting = r.waitingFiscalSync;
  const summary = input.data.reportsSummary;

  if (!summary?.hasSalesData) {
    return [
      { id: "net", label: r.taxNetRevenue, value: waiting, tone: "unknown" },
      { id: "vat", label: r.taxVat, value: waiting, tone: "unknown" },
      { id: "gross", label: r.taxGrossRevenue, value: waiting, tone: "unknown" },
      {
        id: "fiscal_receipts",
        label: r.taxFiscalReceipts,
        value: waiting,
        tone: "unknown",
      },
    ];
  }

  const { taxes } = summary;
  const scope = reportsScope(summary);
  const finance = readPortalPosFinancial(summary.posFinancial);
  const currency =
    scope.financialCurrency || taxes.currency || summary.overview.currency || "";
  const unavailable = finance
    ? r.financialTotalsUnavailable
    : input.t.dashboard.live.posFinancialUnavailable;

  return [
    {
      id: "net",
      label: r.taxNetRevenue,
      value: scope.showMoney && finance
        ? formatMoney(taxes.netRevenueMinor, currency, input.locale)
        : unavailable,
      tone: scope.showMoney ? paymentTone(taxes.netRevenueMinor) : "unknown",
    },
    {
      id: "vat",
      label: r.taxVat,
      value: scope.showMoney && finance
        ? formatMoney(taxes.vatMinor, currency, input.locale)
        : unavailable,
      tone: scope.showMoney ? paymentTone(taxes.vatMinor) : "unknown",
    },
    {
      id: "gross",
      label: r.taxGrossRevenue,
      value: scope.showMoney && finance
        ? formatMoney(taxes.grossRevenueMinor, currency, input.locale)
        : unavailable,
      tone: scope.showMoney ? paymentTone(taxes.grossRevenueMinor) : "unknown",
    },
    {
      id: "fiscal_receipts",
      label: r.taxFiscalReceipts,
      value: String(taxes.fiscalReceiptsCount),
      tone: taxes.fiscalReceiptsCount > 0 ? "ok" : "unknown",
    },
  ];
}

function deriveTrends(input: DeriveReportsInput): TrendCard[] {
  const r = input.t.reports;
  const summary = input.data.reportsSummary;
  const granularity = granularityFromData(input.data);

  if (!summary?.hasSalesData) {
    return [];
  }

  const { businessTrends } = summary;
  const currency =
    reportsScope(summary).financialCurrency ||
    businessTrends.currency ||
    summary.overview.currency ||
    "";
  const trends: TrendCard[] = [];

  // bestSalesDay is the peak revenueSeries bucket — only show when the label
  // matches the period grain (day / month). Hour buckets would mislabel as "day".
  if (granularity === "day" && businessTrends.bestSalesDay?.trim()) {
    trends.push({
      id: "best_day",
      label: r.trendBestDayAdjusted,
      value: businessTrends.bestSalesDay.trim(),
    });
  } else if (granularity === "month" && businessTrends.bestSalesDay?.trim()) {
    trends.push({
      id: "best_month",
      label: r.trendBestMonthAdjusted,
      value: businessTrends.bestSalesDay.trim(),
    });
  }

  if (businessTrends.bestSalesHour?.trim()) {
    trends.push({
      id: "best_hour",
      label: r.trendBestHourAdjusted,
      value: businessTrends.bestSalesHour.trim(),
    });
  }

  if (businessTrends.largestReceiptMinor > 0) {
    trends.push({
      id: "largest_receipt",
      label: r.trendLargestReceiptOriginal,
      value: formatMoney(
        businessTrends.largestReceiptMinor,
        currency,
        input.locale,
      ),
    });
  }

  if (businessTrends.mostUsedPayment?.trim()) {
    trends.push({
      id: "top_payment",
      label: r.trendTopPayment,
      value: formatPaymentTrendLabel(businessTrends.mostUsedPayment, input.t),
    });
  }

  if (businessTrends.mostSoldProduct?.trim()) {
    trends.push({
      id: "top_product",
      label: r.trendTopProduct,
      value: businessTrends.mostSoldProduct.trim(),
    });
  }

  return trends;
}

function deriveExports(input: DeriveReportsInput): ReportExportAction[] {
  const r = input.t.reports;
  const badge = r.comingSoon;

  return [
    { id: "pdf", label: r.exportPdf, disabled: true, badge },
    { id: "excel", label: r.exportExcel, disabled: true, badge },
    { id: "csv", label: r.exportCsv, disabled: true, badge },
    { id: "print", label: r.exportPrint, disabled: true, badge },
  ];
}

function hasPosSync(input: DeriveReportsInput): boolean {
  return input.data.devices.some((d) => Boolean(d.lastSeenAt?.trim()));
}

function granularityLabel(
  granularity: RevenueSeriesGranularity,
  r: DeriveReportsInput["t"]["reports"],
): string {
  if (granularity === "hour") return r.revenueGranularityHourly;
  if (granularity === "month") return r.revenueGranularityMonthly;
  return r.revenueGranularityDaily;
}

function moneyOrDash(
  minor: number,
  currency: string,
  locale: string,
  dash: string,
  show: boolean,
): string {
  return show ? formatMoney(minor, currency, locale) : dash;
}

function deriveFinanceRevenue(input: DeriveReportsInput) {
  const l = input.t.dashboard.live;
  const dash = input.t.labels.dash;
  const summary = input.data.reportsSummary;
  const finance = readPortalPosFinancial(summary?.posFinancial);
  const scope = reportsScope(summary);
  const currency = scope.financialCurrency || summary?.overview.currency || "";
  const show = Boolean(summary?.hasSalesData && scope.showMoney && finance);
  return [
    { id: "original", label: l.financeOriginal, value: moneyOrDash(finance?.original.grossMinor ?? 0, currency, input.locale, dash, show) },
    { id: "refunded", label: l.financeRefunded, value: moneyOrDash(finance?.refunded.grossMinor ?? 0, currency, input.locale, dash, show) },
    { id: "adjusted", label: l.financeAdjusted, value: moneyOrDash(finance?.adjusted.grossMinor ?? 0, currency, input.locale, dash, show) },
  ];
}

function deriveFinanceActivity(input: DeriveReportsInput) {
  const l = input.t.dashboard.live;
  const dash = input.t.labels.dash;
  const finance = readPortalPosFinancial(input.data.reportsSummary?.posFinancial);
  const hasSales = Boolean(input.data.reportsSummary?.hasSalesData);
  if (!finance || !hasSales) {
    return [
      { id: "sales", label: l.financeOriginalSales, value: dash },
      { id: "full", label: l.financeFullRefunds, value: dash },
      { id: "partial", label: l.financePartialRefunds, value: dash },
      { id: "events", label: l.financeRefundEvents, value: dash },
      { id: "cancel", label: l.financeCancellations, value: dash },
    ];
  }
  const cancellations = finance.counts.unpaidCancellationAvailable
    ? String(finance.counts.unpaidCancellationCount ?? 0)
    : l.financeCancellationsUnavailable;
  return [
    { id: "sales", label: l.financeOriginalSales, value: String(finance.original.receiptCount) },
    { id: "full", label: l.financeFullRefunds, value: String(finance.counts.fullyRefundedReceiptCount) },
    { id: "partial", label: l.financePartialRefunds, value: String(finance.counts.partiallyRefundedReceiptCount) },
    { id: "events", label: l.financeRefundEvents, value: String(finance.counts.confirmedRefundEventCount) },
    { id: "affected", label: l.financeAffectedReceipts, value: String(finance.counts.distinctRefundedReceiptCount) },
    { id: "cancel", label: l.financeCancellations, value: cancellations },
  ];
}

function deriveFinanceNotes(input: DeriveReportsInput): string[] {
  const l = input.t.dashboard.live;
  const finance = readPortalPosFinancial(input.data.reportsSummary?.posFinancial);
  if (!finance) return [];
  const notes = [
    l.financeSalePeriodNote,
    l.financeEventPeriodNote,
    formatTemplate(l.financeTimezoneNote, { timezone: finance.timezone }),
  ];
  if (finance.counts.unpaidCancellationAvailable) {
    notes.push(l.financeCancellationLimitation);
  }
  notes.push(
    formatTemplate(l.taxFiscalCount, { count: String(finance.fiscalReceiptsCount) }),
  );
  return notes;
}

function derivePaymentBreakdown(input: DeriveReportsInput) {
  const l = input.t.dashboard.live;
  const o = input.t.orders;
  const summary = input.data.reportsSummary;
  const finance = readPortalPosFinancial(summary?.posFinancial);
  const scope = reportsScope(summary);
  const show = Boolean(summary?.hasSalesData && scope.showMoney && finance);
  return derivePosPaymentBreakdown({
    posFinancial: summary?.posFinancial,
    labels: {
      cash: o.paymentCash,
      card: o.paymentCard,
      voucher: o.paymentVoucher,
      other: o.paymentOther,
      unallocated: l.financeUnallocated,
      total: o.paymentTotal,
    },
    locale: input.locale,
    dash: input.t.labels.dash,
    show,
  });
}

function deriveTaxMatrix(input: DeriveReportsInput) {
  const r = input.t.reports;
  const dash = input.t.labels.dash;
  const summary = input.data.reportsSummary;
  const finance = readPortalPosFinancial(summary?.posFinancial);
  const scope = reportsScope(summary);
  const currency = finance?.currency || scope.financialCurrency || summary?.overview.currency || "";
  const show = Boolean(summary?.hasSalesData && scope.showMoney && finance);
  return [
    { id: "net", label: r.taxNetRevenue, original: finance?.original.netMinor ?? 0, refunded: finance?.refunded.netMinor ?? 0, adjusted: finance?.adjusted.netMinor ?? 0 },
    { id: "vat", label: r.taxVat, original: finance?.original.vatMinor ?? 0, refunded: finance?.refunded.vatMinor ?? 0, adjusted: finance?.adjusted.vatMinor ?? 0 },
    // TAX.LEGACY.1: VAT split by calculation version when legacy VAT is present.
    ...vatCalculationSplit(finance).map((split) => ({
      id: split.id,
      label: vatSplitLabel(split, r),
      original: split.originalMinor,
      refunded: split.refundedMinor,
      adjusted: split.adjustedMinor,
    })),
    { id: "gross", label: r.taxGrossRevenue, original: finance?.original.grossMinor ?? 0, refunded: finance?.refunded.grossMinor ?? 0, adjusted: finance?.adjusted.grossMinor ?? 0 },
  ].map((row) => ({
    id: row.id,
    label: row.label,
    original: moneyOrDash(row.original, currency, input.locale, dash, show),
    refunded: moneyOrDash(row.refunded, currency, input.locale, dash, show),
    adjusted: moneyOrDash(row.adjusted, currency, input.locale, dash, show),
  }));
}

export function deriveReportsState(input: DeriveReportsInput): ReportsDerivedState {
  const r = input.t.reports;
  const l = input.t.dashboard.live;
  const summary = input.data.reportsSummary;
  const hasSalesData = Boolean(summary?.hasSalesData);
  const scope = reportsScope(summary);
  const granularity = granularityFromData(input.data);
  const currency = scope.financialCurrency || summary?.overview.currency || "";
  const finance = readPortalPosFinancial(summary?.posFinancial);
  const products = deriveTopProducts(input);
  const seriesHasMovement = (summary?.revenueSeries ?? []).some(
    (point) =>
      (point.originalGrossMinor ?? 0) !== 0 ||
      (point.refundedGrossMinor ?? 0) !== 0 ||
      (point.adjustedGrossMinor ?? point.revenueMinor) !== 0,
  );

  return {
    overview: deriveOverview(input),
    revenueBreakdown: deriveRevenueBreakdown(input),
    orderBreakdown: deriveOrderBreakdown(input),
    revenueChart: {
      range: mapPeriodToChartRange(input.data.period),
      hasData: Boolean(finance) && hasSalesData && seriesHasMovement,
      placeholderMessage: finance ? r.chartPlaceholder : l.posFinancialUnavailable,
      series: finance ? summary?.revenueSeries ?? [] : [],
      totalValue:
        hasSalesData && scope.showMoney && finance
          ? formatMoney(finance.adjusted.grossMinor, currency, input.locale)
          : input.t.labels.dash,
      currency,
      locale: input.locale,
      granularity,
      granularityLabel: granularityLabel(granularity, r),
      ordersLabel: r.colOrders,
      ariaLabel: r.revenueChartTitle,
      originalLabel: r.chartLegendOriginal,
      refundedLabel: r.chartLegendRefunded,
      adjustedLabel: r.chartLegendAdjusted,
    },
    hourlySales: {
      bars: deriveHourlyBars(input),
      placeholderMessage: finance ? r.waitingPosSync : l.posFinancialUnavailable,
    },
    showHourlySales: granularity !== "hour",
    posPaymentCards: derivePosPayments(input),
    onlinePaymentCards: deriveOnlinePayments(input),
    onlineRevenueHeader: deriveOnlineRevenueHeaderState(input),
    posFinancialAvailable: Boolean(finance),
    financeUnavailableHint: summary && !finance ? l.posFinancialUnavailable : undefined,
    financeRevenue: deriveFinanceRevenue(input),
    financeActivity: deriveFinanceActivity(input),
    financeNotes: deriveFinanceNotes(input),
    paymentBreakdown: derivePaymentBreakdown(input),
    paymentFootnotes: finance
      ? [l.financeCashNotVerified, l.financePayoutNotVerified]
      : [],
    taxMatrix: deriveTaxMatrix(input),
    taxIncomplete: finance?.incompleteNetVat ? l.financeIncompleteVat : undefined,
    taxLegacyNotice: hasLegacyVat(finance) ? r.taxLegacyNotice : undefined,
    taxFiscalNote: finance ? l.taxFiscalNote : undefined,
    topProducts: products.groups,
    skuProducts: products.skus,
    rankingHint: r.rankingAdjustedGross,
    unattributedHint: r.productInventoryNote,
    topEmployees: [],
    taxes: deriveTaxes(input),
    trends: deriveTrends(input),
    exports: deriveExports(input),
    hasPosSync: hasPosSync(input),
  };
}
