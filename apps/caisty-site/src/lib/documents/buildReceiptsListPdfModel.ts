import type { PortalReceiptsResponse } from "../portalApi";
import {
  formatDocumentDateTime,
  formatDocumentMoney,
  formatDocumentTime,
  formatPaymentMethodLabel,
  formatStatusLabel,
  type PaymentMethodLabels,
} from "./formatters";
import type { DocumentMeta } from "./types";

export type ReceiptsListDocumentLabels = {
  brandCloud: string;
  docTitle: string;
  generatedBy: string;
  website: string;
  business: string;
  store: string;
  period: string;
  date: string;
  generatedAt: string;
  timezone: string;
  currency: string;
  receiptSummary: string;
  paymentSummary: string;
  paymentTotal: string;
  kpiPosRevenue: string;
  kpiOriginalPosRevenue?: string;
  kpiConfirmedRefunds?: string;
  kpiAdjustedPosRevenue?: string;
  kpiReceipts: string;
  kpiActiveReceipts: string;
  kpiPrinted: string;
  kpiReprinted: string;
  kpiRefunds: string;
  paymentCash: string;
  paymentCard: string;
  paymentVoucher: string;
  paymentOther: string;
  tableTitle: string;
  tableEmpty: string;
  colReceiptNumber: string;
  colDate: string;
  colTime: string;
  colCashier: string;
  /** EMP.SALES.1 — shown when a receipt has no verified seller. */
  cashierNotRecorded?: string;
  colDevice?: string;
  colPayment: string;
  colAmount: string;
  colOriginal?: string;
  colRefunded?: string;
  colRemaining?: string;
  colStatus: string;
  colFiscal: string;
  colPrintCount: string;
  colLastEvent: string;
  statusActive: string;
  statusRefunded: string;
  statusPartialRefund: string;
  statusVoided: string;
  dash: string;
  reportingSource?: string;
  reportingScope?: string;
  reportingPeriod?: string;
  periodLabel?: string;
};

export type ReceiptsListPdfModel = {
  summary: Array<[string, string]>;
  payments: Array<[string, string]>;
  table: {
    title: string;
    head: string[];
    body: string[][];
    empty: string;
  };
  exportsFullList: boolean;
};

function statusLabel(
  status: string,
  labels: ReceiptsListDocumentLabels,
): string {
  switch (status) {
    case "active":
      return labels.statusActive;
    case "refunded":
      return labels.statusRefunded;
    case "partial_refund":
      return labels.statusPartialRefund;
    case "voided":
      return labels.statusVoided;
    default:
      return status || labels.dash;
  }
}

export function buildReceiptsListPdfModel(input: {
  meta: DocumentMeta;
  labels: ReceiptsListDocumentLabels;
  page: PortalReceiptsResponse;
}): ReceiptsListPdfModel {
  const { meta, labels, page } = input;
  const { summary } = page;
  const currency =
    summary.financialCurrency || summary.paymentSummary.currency || meta.currency;
  const { locale, timezone } = meta;
  const dash = labels.dash;
  const money = (cents: number) =>
    currency ? formatDocumentMoney(cents, currency, locale) : dash;
  const paymentLabels: PaymentMethodLabels = {
    cash: labels.paymentCash,
    card: labels.paymentCard,
    voucher: labels.paymentVoucher,
    other: labels.paymentOther,
    dash,
  };

  const finance = page.summary.posFinancial ?? page.posFinancial;
  const originalLabel = labels.kpiOriginalPosRevenue ?? labels.kpiPosRevenue;
  const refundedLabel = labels.kpiConfirmedRefunds ?? labels.kpiRefunds;
  const adjustedLabel = labels.kpiAdjustedPosRevenue ?? labels.kpiPosRevenue;

  return {
    exportsFullList: true,
    summary: [
      [
        originalLabel,
        finance ? money(finance.original.grossMinor) : dash,
      ],
      [
        refundedLabel,
        finance ? money(finance.refunded.grossMinor) : dash,
      ],
      [
        adjustedLabel,
        finance ? money(finance.adjusted.grossMinor) : dash,
      ],
      [labels.kpiReceipts, String(summary.receiptsCount)],
      [labels.kpiActiveReceipts, String(summary.activeCount)],
      [labels.kpiPrinted, String(summary.printedCount)],
      [labels.kpiReprinted, String(summary.reprintedCount)],
      [labels.kpiRefunds, String(summary.refundsCount)],
    ],
    payments: finance
      ? [
          [labels.paymentCash, money(finance.adjusted.payments.cashMinor)],
          [labels.paymentCard, money(finance.adjusted.payments.cardMinor)],
          [labels.paymentVoucher, money(finance.adjusted.payments.voucherMinor)],
          [labels.paymentOther, money(finance.adjusted.payments.otherMinor)],
          [labels.paymentTotal, money(finance.adjusted.grossMinor)],
        ]
      : [
          [labels.paymentCash, dash],
          [labels.paymentCard, dash],
          [labels.paymentVoucher, dash],
          [labels.paymentOther, dash],
          [labels.paymentTotal, dash],
        ],
    table: {
      title: labels.tableTitle,
      head: [
        labels.colReceiptNumber,
        labels.colDate,
        labels.colTime,
        labels.colDevice || labels.colCashier,
        labels.colCashier,
        labels.colPayment,
        labels.colOriginal || labels.colAmount,
        labels.colRefunded || "Refunded",
        labels.colRemaining || "Remaining",
        labels.colStatus,
        labels.colFiscal,
      ],
      body: page.receipts.map((receipt) => {
        const issued = receipt.issuedAt;
        const original = receipt.amountCents;
        const refunded = receipt.refundedAmountCents ?? 0;
        const remaining =
          receipt.remainingAmountCents != null
            ? receipt.remainingAmountCents
            : Math.max(0, original - refunded);
        return [
          receipt.receiptNumber?.trim() || receipt.localReceiptId || dash,
          issued
            ? formatDocumentDateTime(new Date(issued), locale, timezone)
                .split(",")[0]
                ?.trim() || dash
            : dash,
          formatDocumentTime(issued, locale, timezone, dash),
          receipt.deviceName?.trim() || receipt.stationCode?.trim() || dash,
          // EMP.SALES.1 — original seller only; the station is not a person.
          receipt.cashier?.trim() || labels.cashierNotRecorded || dash,
          formatPaymentMethodLabel(receipt.paymentMethod, paymentLabels),
          money(original),
          money(refunded),
          money(remaining),
          statusLabel(receipt.status, labels),
          formatStatusLabel(receipt.fiscalStatus, dash),
        ];
      }),
      empty: labels.tableEmpty,
    },
  };
}
