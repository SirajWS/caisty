import type { PortalReceiptDetailResponse } from "../portalApi";
import {
  formatDocumentDateTime,
  formatDocumentMoney,
  formatDocumentTime,
  formatPaymentMethodLabel,
  formatStatusLabel,
  type PaymentMethodLabels,
} from "./formatters";
import type { DocumentMeta } from "./types";
import { historicalReceiptIdentity, receiptIssuerView } from "../receipts/receiptIssuer";
import {
  receiptDiscount,
  receiptVatBreakdown,
  vatRateLabel,
} from "../receipts/receiptPresentation";

export type ReceiptDetailDocumentLabels = {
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
  receiptDetails: string;
  colReceipt: string;
  colTime: string;
  colCustomer: string;
  colPayment: string;
  colFiscal: string;
  colAmount: string;
  colDevice: string;
  colCashier: string;
  /** EMP.SALES.1 — shown when a receipt has no verified seller. */
  cashierNotRecorded?: string;
  colStatus: string;
  colProduct: string;
  colQuantity: string;
  colUnitPrice: string;
  colLineTotal: string;
  itemsTitle: string;
  itemsEmpty: string;
  totalsTitle: string;
  discounts: string;
  /** RECEIPT.CONSISTENCY.1a */
  vatBreakdownTitle?: string;
  vatBreakdownUnavailable?: string;
  /** TAX.LEGACY.1 */
  vatAsRecorded?: string;
  vatLegacyNotice?: string;
  vatRateLabel?: string;
  /** RECEIPT.PRESENTATION.CLOUD.1 — issuer as frozen at checkout. */
  issuerTitle?: string;
  issuerNotRecorded?: string;
  issuerName?: string;
  issuerLegalName?: string;
  issuerAddress?: string;
  issuerVatId?: string;
  issuerTaxNumber?: string;
  issuerPhone?: string;
  issuerStation?: string;
  issuerQueue?: string;
  issuerFooter?: string;
  netTotal: string;
  taxTotal: string;
  grossTotal: string;
  sectionPayment: string;
  sectionFiscal: string;
  sectionPrintStats: string;
  sectionActivity: string;
  fiscalPendingNote: string;
  originalPrint: string;
  reprintCount: string;
  lastPrintTime: string;
  stationCode: string;
  reprintActor: string;
  printStatusUnknown: string;
  printStatusCreated: string;
  printStatusPrintRequested: string;
  printStatusReprintRequested: string;
  activityEmpty: string;
  paymentCash: string;
  paymentCard: string;
  paymentVoucher: string;
  paymentOther: string;
  yes: string;
  no: string;
  dash: string;
  statusActive: string;
  statusRefunded: string;
  statusPartialRefund: string;
  statusVoided: string;
};

export type ReceiptDetailPdfModel = {
  /** Document header identity of this receipt (recorded issuer / station or "not recorded"). */
  headerIdentity: { businessName: string; storeName: string };
  /** Historical issuer rows; null = not recorded (never today's profile). */
  issuer: { rows: Array<[string, string]>; logoSha256: string | null } | null;
  summary: Array<[string, string]>;
  products: { head: string[]; body: string[][]; empty: string };
  totals: Array<[string, string]>;
  /** VAT per rate from stored data only; null = not available. */
  vatBreakdown: { head: string[]; body: string[][] } | null;
  /** TAX.LEGACY.1: legacy VAT (as recorded); no per-rate breakdown. */
  vatLegacy: boolean;
  payment: Array<[string, string]>;
  fiscal: Array<[string, string]>;
  printStats: Array<[string, string]>;
  activity: Array<[string, string]>;
  showFiscalPending: boolean;
  receiptLabel: string;
};

function describePrintStatus(
  status: string | undefined,
  labels: ReceiptDetailDocumentLabels,
  dash: string,
): string {
  switch (status) {
    case "created":
      return labels.printStatusCreated;
    case "print_requested":
      return labels.printStatusPrintRequested;
    case "reprint_requested":
      return labels.printStatusReprintRequested;
    case "unknown":
      return labels.printStatusUnknown;
    default:
      return dash;
  }
}

function receiptStatusLabel(
  status: string,
  labels: ReceiptDetailDocumentLabels,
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

export function buildReceiptDetailPdfModel(input: {
  meta: DocumentMeta;
  labels: ReceiptDetailDocumentLabels;
  detail: PortalReceiptDetailResponse;
}): ReceiptDetailPdfModel {
  const { meta, labels, detail } = input;
  const receipt = detail.receipt;
  const currency = receipt.currency || meta.currency;
  const { locale, timezone } = meta;
  const dash = labels.dash;
  const money = (cents: number) =>
    formatDocumentMoney(cents, currency, locale);
  const paymentLabels: PaymentMethodLabels = {
    cash: labels.paymentCash,
    card: labels.paymentCard,
    voucher: labels.paymentVoucher,
    other: labels.paymentOther,
    dash,
  };

  const receiptLabel =
    receipt.receiptNumber?.trim() || receipt.localReceiptId || dash;
  // RECEIPT.CONSISTENCY.1a — same rules as every POS receipt view.
  const discount = receiptDiscount(receipt);
  const vat = receiptVatBreakdown(receipt);
  const paymentMethod = formatPaymentMethodLabel(
    receipt.paymentMethod,
    paymentLabels,
  );
  const fiscalStatus = formatStatusLabel(receipt.fiscalStatus, dash);
  // F-06 — Core 1.0 has no fiscalisation: never print "Fiscalization pending".
  const showFiscalPending = false;

  const activity = (detail.timeline ?? [])
    .slice()
    .sort(
      (a, b) =>
        new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
    )
    .map((event) => [
      formatDocumentTime(event.occurredAt, locale, timezone, dash),
      `${event.label}${event.summary ? ` — ${event.summary}` : ""}`,
    ] as [string, string]);

  const identity = historicalReceiptIdentity(
    receipt.presentation ?? null,
    labels.issuerNotRecorded ?? "Not recorded",
  );
  const issuer = receiptIssuerView(receipt.presentation ?? null, {
    issuerName: labels.issuerName ?? "Company",
    issuerLegalName: labels.issuerLegalName ?? "Legal name",
    issuerAddress: labels.issuerAddress ?? "Address",
    issuerVatId: labels.issuerVatId ?? "VAT ID",
    issuerTaxNumber: labels.issuerTaxNumber ?? "Tax number",
    issuerPhone: labels.issuerPhone ?? "Phone",
    issuerStation: labels.issuerStation ?? "Station",
    issuerQueue: labels.issuerQueue ?? "Queue number",
    issuerFooter: labels.issuerFooter ?? "Receipt footer",
  });

  return {
    receiptLabel,
    showFiscalPending,
    issuer: issuer.recorded ? { rows: issuer.rows, logoSha256: issuer.logoSha256 } : null,
    headerIdentity: { businessName: identity.businessName, storeName: identity.storeName },
    summary: [
      [labels.colReceipt, receiptLabel],
      [labels.colStatus, receiptStatusLabel(receipt.status, labels)],
      [labels.colPayment, paymentMethod],
      [labels.colFiscal, fiscalStatus],
      [labels.colAmount, money(receipt.grossCents)],
      [
        labels.colTime,
        receipt.issuedAt
          ? formatDocumentDateTime(new Date(receipt.issuedAt), locale, timezone)
          : dash,
      ],
      [labels.colCashier, receipt.cashier?.trim() || labels.cashierNotRecorded || dash],
      // Recorded station name when present; older receipts keep the device label.
      [labels.colDevice, identity.stationName || receipt.deviceName?.trim() || dash],
      [labels.stationCode, receipt.stationCode?.trim() || dash],
      [labels.colCustomer, receipt.customer?.trim() || dash],
    ],
    products: {
      head: [
        labels.colProduct,
        labels.colQuantity,
        labels.colUnitPrice,
        labels.colLineTotal,
      ],
      body: (receipt.items ?? []).map((line) => [
        line.productName?.trim() || line.sku?.trim() || dash,
        String(line.quantity),
        line.unitPriceCents != null
          ? money(line.unitPriceCents)
          : dash,
        money(line.lineTotalCents),
      ]),
      empty: labels.itemsEmpty,
    },
    totals: [
      [labels.discounts, discount.known ? money(-discount.cents) : dash],
      [labels.netTotal, money(receipt.netCents)],
      [
        vat.legacy ? (labels.vatAsRecorded ?? "VAT (as recorded)") : labels.taxTotal,
        money(receipt.taxCents),
      ],
      [labels.grossTotal, money(receipt.grossCents)],
    ],
    vatLegacy: vat.legacy,
    vatBreakdown: vat.available
      ? {
          head: [
            labels.vatRateLabel ?? "Rate",
            labels.netTotal,
            labels.taxTotal,
            labels.grossTotal,
          ],
          body: vat.rows.map((row) => [
            vatRateLabel(row.rateBps),
            money(row.netCents),
            money(row.taxCents),
            money(row.grossCents),
          ]),
        }
      : null,
    payment: [
      [labels.colPayment, paymentMethod],
      [labels.colAmount, money(receipt.grossCents)],
      [labels.colStatus, receiptStatusLabel(receipt.status, labels)],
    ],
    fiscal: [[labels.colFiscal, fiscalStatus]],
    printStats: [
      [
        labels.originalPrint,
        describePrintStatus(detail.printStats.status, labels, dash),
      ],
      [
        labels.reprintCount,
        detail.printStats.status === "unknown"
          ? dash
          : String(
              detail.printStats.reprintRequestCount ??
                detail.printStats.reprintCount,
            ),
      ],
      [
        labels.lastPrintTime,
        detail.printStats.lastPrintAt
          ? formatDocumentDateTime(
              new Date(detail.printStats.lastPrintAt),
              locale,
              timezone,
            )
          : dash,
      ],
      [
        labels.reprintActor,
        detail.printStats.reprintActor?.trim() ||
          receipt.reprintActor?.trim() ||
          dash,
      ],
    ],
    activity,
  };
}
