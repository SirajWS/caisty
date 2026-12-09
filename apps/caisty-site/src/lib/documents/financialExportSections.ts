/**
 * REFUND.4c.6 — shared authoritative financial sections for Portal PDF/CSV.
 * Consumes posFinancial / productReporting / revenueSeries only — no second calculator.
 */

import { vatCalculationSplit, vatSplitLabel } from "../reports/vatCalculationSplit";
import { formatDocumentMoney } from "./formatters";
import { readPortalPosFinancial } from "../portal/posFinancial";
import type { PortalPosFinancialSummary, PortalReportsSummary } from "../portalApi";

export type ExportKv = [string, string];

export type ExportTable = {
  head: string[];
  body: string[][];
  emptyMessage: string;
};

export type FinancialExportLabels = {
  dash: string;
  originalPosGross: string;
  refundedPosGross: string;
  adjustedPosGross: string;
  onlineRevenue: string;
  adjustedCombined: string;
  originalReceipts: string;
  averageOriginalReceipt: string;
  confirmedRefundEvents: string;
  distinctAffectedReceipts: string;
  fullyRefundedReceipts: string;
  partiallyRefundedReceipts: string;
  unpaidCanceledOrders: string;
  paymentMethod: string;
  financeOriginal: string;
  financeRefunded: string;
  financeAdjusted: string;
  paymentCash: string;
  paymentCard: string;
  paymentVoucher: string;
  paymentOther: string;
  paymentUnallocated: string;
  paymentTotal: string;
  taxMetric: string;
  taxNet: string;
  taxVat: string; // maps to ReportsDocumentLabels.taxVat
  /** TAX.LEGACY.1: "{{count}}" = original receipt count of the class. */
  taxVatInclusive?: string;
  taxVatLegacy?: string;
  taxLegacyNotice?: string;
  taxGross: string;
  incompleteTax: string;
  paymentNotCashDrawer: string;
  bucket: string;
  originalSales: string;
  adjustedNet: string;
  adjustedVat: string;
  adjustedGross: string;
  productName: string;
  sku: string;
  qtyOriginal: string;
  qtyRefunded: string;
  qtyAdjusted: string;
  revenueOriginal: string;
  revenueRefunded: string;
  revenueAdjusted: string;
  reportingSourceCloud: string;
  reportingSourceUnavailable: string;
  scopeOrganization: string;
  financeUnavailable: string;
};

function money(
  minor: number | null | undefined,
  currency: string,
  locale: string,
  dash: string,
): string {
  if (minor == null || !Number.isFinite(minor)) return dash;
  return formatDocumentMoney(minor, currency, locale);
}

function countOrDash(value: number | null | undefined, dash: string): string {
  if (value == null || !Number.isFinite(value)) return dash;
  return String(value);
}

export function buildFinancialSummaryRows(input: {
  finance: PortalPosFinancialSummary | null;
  onlineRevenueMinor: number | null;
  onlineAvailable: boolean;
  labels: FinancialExportLabels;
  locale: string;
}): ExportKv[] {
  const { finance, labels, locale } = input;
  if (!finance) {
    return [
      [labels.originalPosGross, labels.dash],
      [labels.refundedPosGross, labels.dash],
      [labels.adjustedPosGross, labels.dash],
      [labels.onlineRevenue, labels.dash],
      [labels.adjustedCombined, labels.dash],
      [labels.originalReceipts, labels.dash],
      [labels.averageOriginalReceipt, labels.dash],
      [labels.confirmedRefundEvents, labels.dash],
      [labels.distinctAffectedReceipts, labels.dash],
      [labels.fullyRefundedReceipts, labels.dash],
      [labels.partiallyRefundedReceipts, labels.dash],
      [labels.unpaidCanceledOrders, labels.dash],
    ];
  }
  const currency = finance.currency;
  const online =
    input.onlineAvailable && input.onlineRevenueMinor != null
      ? money(input.onlineRevenueMinor, currency, locale, labels.dash)
      : labels.dash;
  const combined =
    input.onlineAvailable && input.onlineRevenueMinor != null
      ? money(
          finance.adjusted.grossMinor + input.onlineRevenueMinor,
          currency,
          locale,
          labels.dash,
        )
      : labels.dash;

  return [
    [labels.originalPosGross, money(finance.original.grossMinor, currency, locale, labels.dash)],
    [labels.refundedPosGross, money(finance.refunded.grossMinor, currency, locale, labels.dash)],
    [labels.adjustedPosGross, money(finance.adjusted.grossMinor, currency, locale, labels.dash)],
    [labels.onlineRevenue, online],
    [labels.adjustedCombined, combined],
    [labels.originalReceipts, countOrDash(finance.original.receiptCount, labels.dash)],
    [
      labels.averageOriginalReceipt,
      money(finance.averageOriginalReceiptMinor, currency, locale, labels.dash),
    ],
    [
      labels.confirmedRefundEvents,
      countOrDash(
        finance.counts?.confirmedRefundEventCount ?? finance.refunded.confirmedEventCount,
        labels.dash,
      ),
    ],
    [
      labels.distinctAffectedReceipts,
      countOrDash(
        finance.counts?.distinctRefundedReceiptCount ?? finance.refunded.distinctReceiptCount,
        labels.dash,
      ),
    ],
    [
      labels.fullyRefundedReceipts,
      countOrDash(finance.counts?.fullyRefundedReceiptCount, labels.dash),
    ],
    [
      labels.partiallyRefundedReceipts,
      countOrDash(finance.counts?.partiallyRefundedReceiptCount, labels.dash),
    ],
    [
      labels.unpaidCanceledOrders,
      finance.counts?.unpaidCancellationAvailable
        ? countOrDash(finance.counts.unpaidCancellationCount, labels.dash)
        : labels.dash,
    ],
  ];
}

export function buildPaymentMatrixTable(input: {
  finance: PortalPosFinancialSummary | null;
  labels: FinancialExportLabels;
  locale: string;
}): ExportTable {
  const { finance, labels, locale } = input;
  const head = [
    labels.paymentMethod,
    labels.financeOriginal,
    labels.financeRefunded,
    labels.financeAdjusted,
  ];
  if (!finance) {
    return { head, body: [], emptyMessage: labels.financeUnavailable };
  }
  const currency = finance.currency;
  const m = (minor: number) => money(minor, currency, locale, labels.dash);
  const rows: Array<[string, number, number, number]> = [
    [
      labels.paymentCash,
      finance.original.payments.cashMinor,
      finance.refunded.payments.cashMinor,
      finance.adjusted.payments.cashMinor,
    ],
    [
      labels.paymentCard,
      finance.original.payments.cardMinor,
      finance.refunded.payments.cardMinor,
      finance.adjusted.payments.cardMinor,
    ],
    [
      labels.paymentVoucher,
      finance.original.payments.voucherMinor,
      finance.refunded.payments.voucherMinor,
      finance.adjusted.payments.voucherMinor,
    ],
    [
      labels.paymentOther,
      finance.original.payments.otherMinor,
      finance.refunded.payments.otherMinor,
      finance.adjusted.payments.otherMinor,
    ],
  ];
  const unallocated =
    finance.original.payments.unallocatedMinor +
    finance.refunded.payments.unallocatedMinor +
    finance.adjusted.payments.unallocatedMinor;
  if (unallocated !== 0) {
    rows.push([
      labels.paymentUnallocated,
      finance.original.payments.unallocatedMinor,
      finance.refunded.payments.unallocatedMinor,
      finance.adjusted.payments.unallocatedMinor,
    ]);
  }
  rows.push([
    labels.paymentTotal,
    finance.original.grossMinor,
    finance.refunded.grossMinor,
    finance.adjusted.grossMinor,
  ]);
  return {
    head,
    body: rows.map(([label, o, r, a]) => [label, m(o), m(r), m(a)]),
    emptyMessage: labels.financeUnavailable,
  };
}

export function buildTaxMatrixTable(input: {
  finance: PortalPosFinancialSummary | null;
  labels: FinancialExportLabels;
  locale: string;
}): ExportTable {
  const { finance, labels, locale } = input;
  const head = [
    labels.taxMetric,
    labels.financeOriginal,
    labels.financeRefunded,
    labels.financeAdjusted,
  ];
  if (!finance) {
    return { head, body: [], emptyMessage: labels.financeUnavailable };
  }
  const currency = finance.currency;
  const incomplete = Boolean(finance.incompleteNetVat || finance.adjusted.incompleteNetVat);
  const m = (minor: number) =>
    incomplete ? labels.dash : money(minor, currency, locale, labels.dash);
  return {
    head,
    body: [
      [
        labels.taxNet,
        m(finance.original.netMinor),
        m(finance.refunded.netMinor),
        m(finance.adjusted.netMinor),
      ],
      [
        labels.taxVat,
        m(finance.original.vatMinor),
        m(finance.refunded.vatMinor),
        m(finance.adjusted.vatMinor),
      ],
      // TAX.LEGACY.1: VAT split by calculation version (stored sums only).
      ...vatCalculationSplit(finance).map((split) => [
        vatSplitLabel(split, {
          taxVatInclusive: labels.taxVatInclusive ?? "VAT — Version 2 (inclusive) · {{count}} receipts",
          taxVatLegacy: labels.taxVatLegacy ?? "VAT — Legacy (as recorded) · {{count}} receipts",
        }),
        m(split.originalMinor),
        m(split.refundedMinor),
        m(split.adjustedMinor),
      ]),
      [
        labels.taxGross,
        money(finance.original.grossMinor, currency, locale, labels.dash),
        money(finance.refunded.grossMinor, currency, locale, labels.dash),
        money(finance.adjusted.grossMinor, currency, locale, labels.dash),
      ],
    ],
    emptyMessage: incomplete ? labels.incompleteTax : labels.financeUnavailable,
  };
}

export function buildPeriodBucketTable(input: {
  finance: PortalPosFinancialSummary | null;
  series: PortalReportsSummary["revenueSeries"];
  labels: FinancialExportLabels;
  locale: string;
  emptyMessage: string;
}): ExportTable {
  const { finance, labels, locale } = input;
  // CURRENCY.INTL.1 — no TND default; an unknown currency renders explicitly.
  const currency = finance?.currency || "";
  const head = [
    labels.bucket,
    labels.originalSales,
    labels.financeOriginal,
    labels.financeRefunded,
    labels.financeAdjusted,
    labels.adjustedNet,
    labels.adjustedVat,
  ];
  if (!finance) {
    return { head, body: [], emptyMessage: labels.financeUnavailable };
  }
  const active = (input.series || []).filter(
    (point) =>
      (point.originalGrossMinor ?? 0) !== 0 ||
      (point.refundedGrossMinor ?? 0) !== 0 ||
      (point.adjustedGrossMinor ?? point.revenueMinor) !== 0 ||
      point.ordersCount > 0,
  );
  const m = (minor: number | null | undefined) =>
    money(minor, currency, locale, labels.dash);
  return {
    head,
    body: active.map((point) => {
      const incomplete = Boolean(point.incompleteNetVat);
      return [
        point.label,
        countOrDash(point.ordersCount, labels.dash),
        m(point.originalGrossMinor ?? 0),
        m(point.refundedGrossMinor ?? 0),
        m(point.adjustedGrossMinor ?? point.revenueMinor),
        incomplete ? labels.dash : m(point.adjustedNetMinor),
        incomplete ? labels.dash : m(point.adjustedVatMinor),
      ];
    }),
    emptyMessage: input.emptyMessage,
  };
}

export function buildProductStatsTable(input: {
  finance: PortalPosFinancialSummary | null;
  productReporting: PortalReportsSummary["productReporting"] | null | undefined;
  labels: FinancialExportLabels;
  locale: string;
}): ExportTable {
  const { finance, labels, locale } = input;
  const head = [
    labels.productName,
    labels.sku,
    labels.qtyOriginal,
    labels.qtyRefunded,
    labels.qtyAdjusted,
    labels.revenueOriginal,
    labels.revenueRefunded,
    labels.revenueAdjusted,
  ];
  if (!finance || !input.productReporting?.products?.length) {
    return { head, body: [], emptyMessage: labels.financeUnavailable };
  }
  const currency = finance.currency;
  const m = (minor: number) => money(minor, currency, locale, labels.dash);
  const products = [...input.productReporting.products].sort(
    (a, b) =>
      b.adjustedGrossMinor - a.adjustedGrossMinor ||
      a.productName.localeCompare(b.productName),
  );
  return {
    head,
    body: products.map((product) => [
      product.productName,
      product.sku || product.productKey || labels.dash,
      product.originalQuantity == null ? labels.dash : String(product.originalQuantity),
      // REPORTS.PDF.LAYOUT.2 — no refund at all is a quantity of 0, matching the 0.000 amount.
      product.refundedQuantity == null
        ? product.refundedGrossMinor === 0
          ? "0"
          : labels.dash
        : String(product.refundedQuantity),
      product.adjustedQuantity == null ? labels.dash : String(product.adjustedQuantity),
      m(product.originalGrossMinor),
      m(product.refundedGrossMinor),
      m(product.adjustedGrossMinor),
    ]),
    emptyMessage: labels.financeUnavailable,
  };
}

export function resolveReportsFinance(summary: PortalReportsSummary) {
  return readPortalPosFinancial(summary.posFinancial);
}
