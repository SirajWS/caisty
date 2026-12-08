import { formatMinorUnits } from "../money/formatMinorUnits";
import { pickOperationalPaymentCurrency } from "@caisty/business-currency";
import { formatPortalTime } from "../formatLatin";
import { financialCurrencyScope } from "../portal/financialCurrencyScope";
import { readPortalPosFinancial } from "../portal/posFinancial";
import { derivePosPaymentBreakdown } from "../portal/derivePosPaymentBreakdown";
import {
  deriveOnlinePaymentCards as buildOnlinePaymentCards,
  deriveOnlineRevenueHeader,
  derivePosPaymentCards as buildPosPaymentCards,
} from "../portal/derivePaymentSummaryCards";
import {
  formatPortalOrderStatus,
  formatPortalPaymentMethod,
} from "../portal/portalSalesLabels";
import type { PortalOpenShiftRecord } from "../portalApi";
import {
  presentFiscalStatus,
  type FiscalConfigInput,
  type FiscalStatusLabels,
  type WithFiscalConfig,
} from "../fiscal/fiscalStatusPresentation";
import type {
  DeriveOrdersInput,
  OrdersDerivedState,
  OrdersKpi,
  PortalOrderRecord,
  PortalReceiptRecord,
  PosOrderRow,
  ProviderOrderRow,
  PaymentMethodCard,
} from "./types";

function formatMoney(minor: number, currency: string, locale: string): string {
  return formatMinorUnits(minor, currency, locale);
}

function formatTime(iso: string | null, locale: string, timezone: string): string {
  return formatPortalTime(iso, locale, timezone);
}

// FISCAL.STATUS.1: the stored status is presented through the organization's fiscal
// configuration (no raw "pending" where no fiscal integration exists).
function formatFiscalStatus(
  status: string,
  dash: string,
  config: FiscalConfigInput | null | undefined,
  labels: FiscalStatusLabels,
): string {
  if (!status.trim() && !config) return dash;
  return presentFiscalStatus({ config, storedStatus: status, labels }).label;
}

function waitingKpi(id: string, label: string, hint: string, dash: string): OrdersKpi {
  return { id, label, value: dash, hint };
}

function hasSyncedSalesData(sales: NonNullable<DeriveOrdersInput["data"]["sales"]>): boolean {
  return (
    sales.summary.allOrdersCount > 0 ||
    sales.summary.receiptsCount > 0 ||
    sales.orders.length > 0 ||
    sales.providerOrders.length > 0 ||
    sales.receipts.length > 0
  );
}

function derivePosPaymentCards(input: DeriveOrdersInput): PaymentMethodCard[] {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const sales = input.data.sales;

  return buildPosPaymentCards({
    summary: sales?.summary.paymentSummary,
    fallbackCurrency: sales?.summary.paymentSummary.currency || "",
    labels: {
      paymentCash: o.paymentCash,
      paymentCard: o.paymentCard,
      paymentVoucher: o.paymentVoucher,
      paymentOther: o.paymentOther,
    },
    locale: input.locale,
    dash,
    hasData: Boolean(sales && hasSyncedSalesData(sales)),
  });
}

function deriveOnlineRevenueHeaderState(input: DeriveOrdersInput) {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const sales = input.data.sales;
  const currency = pickOperationalPaymentCurrency({
    recordedCurrency: sales?.summary.onlinePaymentSummary?.currency,
    fallbackCurrency: sales?.summary.paymentSummary.currency,
    hasRecordedAmounts: (sales?.summary.onlineRevenueCents ?? 0) > 0,
  });

  return deriveOnlineRevenueHeader({
    onlineRevenueCents: sales?.summary.onlineRevenueCents ?? 0,
    currency,
    labels: {
      kpiOnlineRevenue: o.kpiOnlineRevenue,
      kpiOnlineRevenueInfo: o.kpiOnlineRevenueInfo,
    },
    locale: input.locale,
    dash,
    hasData: Boolean(sales && hasSyncedSalesData(sales)),
  });
}

function deriveOnlinePaymentCards(input: DeriveOrdersInput): PaymentMethodCard[] {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const sales = input.data.sales;

  return buildOnlinePaymentCards({
    summary: sales?.summary.onlinePaymentSummary,
    fallbackCurrency: sales?.summary.paymentSummary.currency || "",
    labels: {
      onlineCashPaid: o.onlineCashPaid,
      onlineCardPaid: o.onlineCardPaid,
      onlinePaidOnline: o.onlinePaidOnline,
      onlinePending: o.onlinePending,
      onlinePaidTotal: o.onlinePaidTotal,
    },
    locale: input.locale,
    dash,
    hasData: Boolean(sales && hasSyncedSalesData(sales)),
  });
}

function deriveOrderKpis(input: DeriveOrdersInput): OrdersKpi[] {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const sales = input.data.sales;

  if (!sales || !hasSyncedSalesData(sales)) {
    const hint = o.waitingPosSyncShort;
    return [
      waitingKpi("all_orders", o.kpiAllOrders, hint, dash),
      waitingKpi("pos_orders", o.kpiPosOrders, hint, dash),
      waitingKpi("online_orders", o.kpiOnlineOrders, hint, dash),
      waitingKpi("receipts", o.kpiReceipts, hint, dash),
      waitingKpi("refunds", o.kpiRefunds, hint, dash),
      waitingKpi("open_shift", o.kpiOpenShift, hint, dash),
    ];
  }

  const { summary } = sales;
  const openShiftValue = formatOpenShiftKpi(summary.openShift, o);

  return [
    {
      id: "all_orders",
      label: o.kpiAllOrders,
      value: String(summary.allOrdersCount),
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
    { id: "receipts", label: o.kpiReceipts, value: String(summary.receiptsCount) },
    { id: "refunds", label: o.kpiRefunds, value: String(summary.refundsCount) },
    { id: "open_shift", label: o.kpiOpenShift, ...openShiftValue },
  ];
}

function deriveRevenueKpis(input: DeriveOrdersInput): OrdersKpi[] {
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const sales = input.data.sales;

  if (!sales || !hasSyncedSalesData(sales)) {
    const hint = o.waitingPosSyncShort;
    return [
      waitingKpi("original_pos", o.kpiOriginalPosRevenue, hint, dash),
      waitingKpi("pos_refunds", o.kpiConfirmedRefunds, hint, dash),
      waitingKpi("adjusted_pos", o.kpiAdjustedPosRevenue, hint, dash),
      waitingKpi("online_revenue", o.kpiOnlineRevenue, hint, dash),
      waitingKpi("adjusted_combined", o.kpiAdjustedCombined, hint, dash),
    ];
  }

  const { summary } = sales;
  const finance = readPortalPosFinancial(summary.posFinancial ?? sales.posFinancial);
  const scope = financialCurrencyScope(summary);
  const currency =
    finance?.currency ||
    scope.financialCurrency ||
    summary.paymentSummary.currency ||
    "";
  const moneyHint = !scope.showMoney ? o.financialTotalsUnavailable : undefined;
  const missingHint = input.t.dashboard.live.posFinancialUnavailable;
  const showPosMoney = Boolean(finance && scope.showMoney);
  const onlineMinor = summary.onlineRevenueCents ?? 0;

  return [
    {
      id: "original_pos",
      label: o.kpiOriginalPosRevenue,
      value: showPosMoney && finance
        ? formatMoney(finance.original.grossMinor, currency, input.locale)
        : dash,
      hint: finance ? moneyHint : missingHint,
    },
    {
      id: "pos_refunds",
      label: o.kpiConfirmedRefunds,
      value: showPosMoney && finance
        ? formatMoney(finance.refunded.grossMinor, currency, input.locale)
        : dash,
      hint: finance ? moneyHint : missingHint,
    },
    {
      id: "adjusted_pos",
      label: o.kpiAdjustedPosRevenue,
      value: showPosMoney && finance
        ? formatMoney(finance.adjusted.grossMinor, currency, input.locale)
        : dash,
      hint: finance ? moneyHint : missingHint,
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
      value: showPosMoney && finance
        ? formatMoney(finance.adjusted.grossMinor + onlineMinor, currency, input.locale)
        : dash,
      hint: finance ? moneyHint : missingHint,
    },
  ];
}

function orderLifecycleStatus(
  order: PortalOrderRecord,
  input: DeriveOrdersInput,
): { key: string; label: string } {
  const l = input.t.dashboard.live;
  const receipt = (order.receiptStatus ?? "").trim().toLowerCase();
  if (receipt === "partial_refund") {
    return { key: "partial_refund", label: l.statusPartialRefund };
  }
  if (receipt === "refunded") {
    return { key: "refunded", label: l.statusFullyRefunded };
  }
  const raw = String(order.normalizedStatus ?? order.status ?? "");
  if (raw === "cancelled" || raw === "canceled") {
    return { key: "cancelled", label: l.statusUnpaidCancellation };
  }
  if (raw === "completed") {
    return { key: "completed", label: l.statusCompletedSale };
  }
  return {
    key: raw ?? "completed",
    label: formatPortalOrderStatus(raw, input.t),
  };
}

function formatDisplayedOrderPayment(
  order: PortalOrderRecord,
  input: DeriveOrdersInput,
): string {
  if (
    order.normalizedStatus === "cancelled" ||
    order.status === "cancelled" ||
    order.paymentStatus === "cancelled"
  ) {
    return input.t.orders.statusLabels.cancelled;
  }
  return formatPortalPaymentMethod(order.paymentMethod, input.t);
}

function remainingMinor(order: PortalOrderRecord): number {
  if (typeof order.remainingAmountCents === "number" && Number.isFinite(order.remainingAmountCents)) {
    return Math.max(0, order.remainingAmountCents);
  }
  return Math.max(0, order.amountCents - (order.refundedAmountCents ?? 0));
}

function formatOpenShiftKpi(
  openShift: PortalOpenShiftRecord | null | undefined,
  o: DeriveOrdersInput["t"]["orders"],
): { value: string; hint?: string } {
  if (!openShift) {
    return { value: o.openShiftNo };
  }

  const parts = [
    openShift.cashier?.trim(),
    openShift.deviceName?.trim(),
  ].filter(Boolean);

  return {
    value: o.openShiftYes,
    hint:
      parts.length > 0
        ? parts.join(" · ")
        : `${openShift.durationMinutes} min`,
  };
}

function mapProviderOrderRow(
  order: PortalOrderRecord,
  input: DeriveOrdersInput,
): ProviderOrderRow {
  const dash = input.t.labels.dash;
  const o = input.t.orders;
  const timezone = input.data.sales?.timezone ?? "Europe/Berlin";

  return {
    id: order.id,
    time: formatTime(order.soldAt, input.locale, timezone),
    orderNumber: order.localOrderId || dash,
    provider:
      order.providerName?.trim() ||
      (order.platform?.trim() ? order.platform.trim() : o.unknownProvider),
    customer: order.customerName?.trim() || dash,
    details: order.detailsSummary?.trim() || dash,
    status: orderLifecycleStatus(order, input).label,
    statusKey: orderLifecycleStatus(order, input).key,
    payment: formatDisplayedOrderPayment(order, input),
    amount: formatMoney(order.amountCents, order.currency, input.locale),
    source: order,
  };
}

function mapOrderRow(
  order: PortalOrderRecord,
  input: DeriveOrdersInput,
): PosOrderRow {
  const dash = input.t.labels.dash;
  const timezone = input.data.sales?.timezone ?? "Europe/Berlin";
  const lifecycle = orderLifecycleStatus(order, input);
  const remaining = remainingMinor(order);

  return {
    id: order.id,
    time: formatTime(order.soldAt, input.locale, timezone),
    orderNumber: order.localOrderId || dash,
    status: lifecycle.label,
    statusKey: lifecycle.key,
    payment: formatDisplayedOrderPayment(order, input),
    amount: formatMoney(order.amountCents, order.currency, input.locale),
    refundedAmount: formatMoney(
      order.refundedAmountCents ?? 0,
      order.currency,
      input.locale,
    ),
    remainingAmount: formatMoney(remaining, order.currency, input.locale),
    // EMP.SALES.1 — verified seller only; unknown is explicit, never the station.
    cashier: order.cashier?.trim() || input.t.receipts.cashierNotRecorded || dash,
    device: order.deviceName?.trim() || dash,
    receiptId: order.receiptId,
    receiptNumber: order.receiptNumber?.trim() || dash,
    receiptStatus: order.receiptStatus,
    refundedAmountCents: order.refundedAmountCents,
    hasPaymentChange: order.hasPaymentChange,
    source: order,
  };
}

function mapReceiptLineItems(
  receipt: PortalReceiptRecord,
  input: DeriveOrdersInput,
): OrdersDerivedState["receipts"][number]["items"] {
  const dash = input.t.labels.dash;
  return (receipt.items ?? []).map((line) => ({
    product:
      line.productName?.trim() || line.sku?.trim() || dash,
    quantity: String(line.quantity),
    unitPrice:
      line.unitPriceCents != null
        ? formatMoney(line.unitPriceCents, receipt.currency, input.locale)
        : dash,
    total: formatMoney(line.lineTotalCents, receipt.currency, input.locale),
  }));
}

function mapReceiptRow(
  receipt: PortalReceiptRecord,
  input: WithFiscalConfig<DeriveOrdersInput>,
): OrdersDerivedState["receipts"][number] {
  const dash = input.t.labels.dash;
  const timezone = input.data.sales?.timezone ?? "Europe/Berlin";

  return {
    id: receipt.id,
    receiptNumber:
      receipt.receiptNumber?.trim() || receipt.localReceiptId || dash,
    time: formatTime(receipt.issuedAt, input.locale, timezone),
    customer: receipt.customer?.trim() || dash,
    payment: formatPortalPaymentMethod(receipt.paymentMethod, input.t),
    fiscal: formatFiscalStatus(
      receipt.fiscalStatus,
      dash,
      input.fiscalConfig,
      input.t.fiscalStatus,
    ),
    amount: formatMoney(receipt.amountCents, receipt.currency, input.locale),
    items: mapReceiptLineItems(receipt, input),
    source: receipt,
  };
}

function hasSalesData(
  orders: OrdersDerivedState["orders"],
  providerOrders: OrdersDerivedState["providerOrders"],
  receipts: OrdersDerivedState["receipts"],
): boolean {
  return orders.length > 0 || providerOrders.length > 0 || receipts.length > 0;
}

export function deriveOrdersState(
  input: WithFiscalConfig<DeriveOrdersInput>,
): OrdersDerivedState {
  const sales = input.data.sales;
  const orders = sales?.orders.map((order) => mapOrderRow(order, input)) ?? [];
  const providerOrders =
    sales?.providerOrders.map((order) => mapProviderOrderRow(order, input)) ?? [];
  const receipts =
    sales?.receipts.map((receipt) => mapReceiptRow(receipt, input)) ?? [];
  const finance = readPortalPosFinancial(
    sales?.summary.posFinancial ?? sales?.posFinancial,
  );
  const l = input.t.dashboard.live;
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const hasSales = hasSalesData(orders, providerOrders, receipts);
  const scope = financialCurrencyScope(sales?.summary);
  const posFinancialAvailable = Boolean(finance);
  const financialUnavailableNotice =
    sales && !posFinancialAvailable
      ? l.posFinancialUnavailable
      : undefined;
  const showMoney = Boolean(hasSales && scope.showMoney && finance);

  const financeRevenue = !finance || !hasSales || !scope.showMoney
    ? [
        { id: "original", label: l.financeOriginal, value: dash },
        { id: "refunded", label: l.financeRefunded, value: dash },
        { id: "adjusted", label: l.financeAdjusted, value: dash },
      ]
    : [
        {
          id: "original",
          label: l.financeOriginal,
          value: formatMoney(finance.original.grossMinor, finance.currency, input.locale),
        },
        {
          id: "refunded",
          label: l.financeRefunded,
          value: formatMoney(finance.refunded.grossMinor, finance.currency, input.locale),
        },
        {
          id: "adjusted",
          label: l.financeAdjusted,
          value: formatMoney(finance.adjusted.grossMinor, finance.currency, input.locale),
        },
      ];

  const financeActivity = !finance || !hasSales
    ? [
        { id: "sales", label: l.financeOriginalSales, value: dash },
        { id: "full", label: l.financeFullRefunds, value: dash },
        { id: "partial", label: l.financePartialRefunds, value: dash },
        { id: "events", label: l.financeRefundEvents, value: dash },
        { id: "affected", label: l.financeAffectedReceipts, value: dash },
        { id: "cancel", label: l.financeCancellations, value: dash },
      ]
    : [
        { id: "sales", label: l.financeOriginalSales, value: String(finance.original.receiptCount) },
        { id: "full", label: l.financeFullRefunds, value: String(finance.counts.fullyRefundedReceiptCount) },
        { id: "partial", label: l.financePartialRefunds, value: String(finance.counts.partiallyRefundedReceiptCount) },
        { id: "events", label: l.financeRefundEvents, value: String(finance.counts.confirmedRefundEventCount) },
        { id: "affected", label: l.financeAffectedReceipts, value: String(finance.counts.distinctRefundedReceiptCount) },
        {
          id: "cancel",
          label: l.financeCancellations,
          value: finance.counts.unpaidCancellationAvailable
            ? String(finance.counts.unpaidCancellationCount ?? 0)
            : l.financeCancellationsUnavailable,
        },
      ];

  const financeNotes = finance
    ? [
        l.financeSalePeriodNote,
        l.financeEventPeriodNote,
        l.financeTimezoneNote.split("{{timezone}}").join(finance.timezone),
        ...(finance.counts.unpaidCancellationAvailable
          ? [l.financeCancellationLimitation]
          : []),
      ]
    : [];

  return {
    orderKpis: deriveOrderKpis(input),
    revenueKpis: deriveRevenueKpis(input),
    posPaymentCards: derivePosPaymentCards(input),
    onlinePaymentCards: deriveOnlinePaymentCards(input),
    onlineRevenueHeader: deriveOnlineRevenueHeaderState(input),
    financeRevenue,
    financeActivity,
    financeNotes,
    paymentBreakdown: derivePosPaymentBreakdown({
      posFinancial: finance,
      labels: {
        cash: o.paymentCash,
        card: o.paymentCard,
        voucher: o.paymentVoucher,
        other: o.paymentOther,
        unallocated: l.financeUnallocated,
        total: o.paymentTotal,
      },
      locale: input.locale,
      dash,
      show: showMoney,
    }),
    paymentFootnotes: finance
      ? [l.financeCashNotVerified, l.financePayoutNotVerified]
      : [],
    posFinancialAvailable,
    financialUnavailableNotice,
    orders,
    providerOrders,
    receipts,
    hasSalesData: hasSales,
  };
}
