import type { PortalCorrectionReceiptDocument } from "../portalApi";
import { refundActorLabel } from "../refunds/refundActorLabel";
import {
  compactCorrectionReference,
  formatCorrectionMinorUnits,
  formatStoredTaxRateBps,
} from "../receipts/correctionDocuments";
import {
  formatDocumentDateTime,
  formatDocumentMoney,
  formatPaymentMethodLabel,
  type PaymentMethodLabels,
} from "./formatters";
import type { DocumentMeta } from "./types";

export type CorrectionReceiptDocumentLabels = {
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
  correctionReceipt: string;
  partialRefund: string;
  finalRefund: string;
  unknownRefund: string;
  compactReference: string;
  originalReceipt: string;
  refundConfirmedAt: string;
  canonicalId: string;
  stableReference: string;
  itemsTitle: string;
  itemsEmpty: string;
  amountOnlyItems: string;
  colProduct: string;
  colQuantity: string;
  colGross: string;
  colNet: string;
  colVat: string;
  colTaxRate: string;
  totalsTitle: string;
  refundedGross: string;
  refundedNet: string;
  refundedVat: string;
  originalPaymentMethod: string;
  additionalTitle: string;
  originalGross: string;
  refundReason: string;
  actor: string;
  ownerAuthorization: string;
  refundDevice: string;
  historicalReconstruction: string;
  /** TAX.LEGACY.1 */
  legacyVatCorrection?: string;
  incompleteInformation: string;
  payoutNotConfirmed: string;
  payoutStatus: string;
  currentProfileNote: string;
  paymentCash: string;
  paymentCard: string;
  paymentVoucher: string;
  paymentOther: string;
  unavailable: string;
  dash: string;
};

export type CorrectionReceiptPdfModel = {
  title: string;
  classification: string;
  compactReference: string;
  header: Array<[string, string]>;
  products: { head: string[]; body: string[][]; empty: string };
  amountOnly: boolean;
  totals: Array<[string, string]>;
  additional: Array<[string, string]>;
  notices: string[];
  filenameHint: string;
  containsRemaining: false;
};

function classificationLabel(
  value: PortalCorrectionReceiptDocument["refundClassification"],
  labels: CorrectionReceiptDocumentLabels,
): string {
  if (value === "partial") return labels.partialRefund;
  if (value === "final") return labels.finalRefund;
  return labels.unknownRefund;
}

function money(
  amount: number | null | undefined,
  currency: string,
  locale: string,
  labels: CorrectionReceiptDocumentLabels,
): string {
  return formatCorrectionMinorUnits(amount, currency, locale, labels.unavailable);
}

export function buildCorrectionReceiptPdfModel(input: {
  meta: DocumentMeta;
  labels: CorrectionReceiptDocumentLabels;
  document: PortalCorrectionReceiptDocument;
}): CorrectionReceiptPdfModel {
  const { document, labels, meta } = input;
  const currency = document.currency || meta.currency;
  const locale = meta.locale;
  const dash = labels.dash;
  const paymentLabels: PaymentMethodLabels = {
    cash: labels.paymentCash,
    card: labels.paymentCard,
    voucher: labels.paymentVoucher,
    other: labels.paymentOther,
    dash,
  };

  const amountOnly = document.refundedLineAllocations.length === 0;
  const notices: string[] = [labels.currentProfileNote];
  if (document.legacyReconstructed) notices.push(labels.historicalReconstruction);
  // TAX.LEGACY.1: VAT of a legacy original receipt is shown as recorded.
  if (document.financialCalculationVersion !== 2) {
    notices.push(
      labels.legacyVatCorrection ??
        "The original receipt was recorded with the legacy VAT calculation. VAT amounts are shown as recorded.",
    );
  }
  if (document.incompleteLines || !document.complete) {
    notices.push(labels.incompleteInformation);
  }
  if (document.providerPayoutStatus === "recorded_not_provider_confirmed") {
    notices.push(labels.payoutNotConfirmed);
  }

  const header: Array<[string, string]> = [
    [labels.compactReference, compactCorrectionReference(document.correctionDocumentId)],
    [labels.originalReceipt, document.originalReceiptNumber?.trim() || dash],
    [
      labels.refundConfirmedAt,
      document.occurredAt
        ? formatDocumentDateTime(new Date(document.occurredAt), locale, meta.timezone)
        : dash,
    ],
    [labels.canonicalId, document.correctionDocumentId],
    [labels.stableReference, document.displayReference],
  ];

  const products = {
    head: [
      labels.colProduct,
      labels.colQuantity,
      labels.colGross,
      labels.colNet,
      labels.colVat,
      labels.colTaxRate,
    ],
    body: document.refundedLineAllocations.map((line) => [
      line.storedProductName?.trim() || labels.unavailable,
      line.refundedQuantity == null ? labels.unavailable : String(line.refundedQuantity),
      money(line.refundedGrossAmountCents, currency, locale, labels),
      money(line.refundedNetAmountCents, currency, locale, labels),
      money(line.refundedVatAmountCents, currency, locale, labels),
      formatStoredTaxRateBps(line.storedTaxRateBps, labels.unavailable),
    ]),
    empty: amountOnly ? labels.amountOnlyItems : labels.itemsEmpty,
  };

  const totals: Array<[string, string]> = [
    [labels.refundedNet, money(document.refundedNetAmountCents, currency, locale, labels)],
    [labels.refundedVat, money(document.refundedVatAmountCents, currency, locale, labels)],
    [labels.refundedGross, money(document.refundedGrossAmountCents, currency, locale, labels)],
    [labels.currency, currency],
    [
      labels.originalPaymentMethod,
      formatPaymentMethodLabel(document.originalPaymentMethod, paymentLabels),
    ],
  ];

  const additional: Array<[string, string]> = [
    [labels.refundReason, document.refundReasonLabel?.trim() || document.refundReasonCode || dash],
    [
      labels.originalGross,
      formatDocumentMoney(document.originalGrossAmountCents, currency, locale),
    ],
    [
      labels.refundDevice,
      document.refundStationCode?.trim() || document.refundDeviceId?.trim() || labels.unavailable,
    ],
    [
      labels.actor,
      refundActorLabel(
        { employeeName: document.employeeName, actor: document.actorId },
        labels.ownerAuthorization,
      ) || labels.unavailable,
    ],
    [labels.canonicalId, document.correctionDocumentId],
    [
      labels.payoutStatus,
      document.providerPayoutStatus?.trim() || labels.unavailable,
    ],
  ];

  return {
    title: labels.correctionReceipt,
    classification: classificationLabel(document.refundClassification, labels),
    compactReference: compactCorrectionReference(document.correctionDocumentId),
    header,
    products,
    amountOnly,
    totals,
    additional,
    notices,
    filenameHint: document.correctionDocumentId,
    containsRemaining: false,
  };
}
