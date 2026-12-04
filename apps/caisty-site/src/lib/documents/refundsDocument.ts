import { CaistyPdfDocument } from "./baseDocument";
import {
  formatDocumentDateTime,
  formatDocumentMoney,
  sanitizeFilenamePart,
} from "./formatters";
import type { DocumentMeta } from "./types";
import type { PortalRefundsResponse } from "../portalApi";
import type { PortalTranslations } from "../translations/portal";
import { refundActorLabel } from "../refunds/refundActorLabel";

export type RefundsDocumentLabels = {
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
  reportingPeriod?: string;
  periodLabel?: string;
  reportingSource?: string;
  reportingScope?: string;
  financialSummaryTitle: string;
  unpaidTitle: string;
  paymentTitle: string;
  eventsTitle: string;
  noData: string;
  dash: string;
  na: string;
  colWhen: string;
  colType: string;
  colReceipt: string;
  colCorrection: string;
  colReason: string;
  colRefunded: string;
  colEstimated: string;
  colDevice: string;
  colActor: string;
  ownerAuthorization: string;
  summaryRefundedNet: string;
  paymentCash: string;
  paymentCard: string;
  paymentVoucher: string;
  paymentOther: string;
  paymentUnallocated: string;
  paymentTotal: string;
  typePartial: string;
  typeFull: string;
  typeUnpaid: string;
  summaryRefundedGross: string;
  summaryRefundEvents: string;
  summaryUnpaidCancels: string;
  summaryAffected: string;
};

export function buildRefundsDocumentLabels(
  t: PortalTranslations,
): RefundsDocumentLabels {
  const pdf = t.pdfDocuments;
  const r = t.refunds;
  return {
    brandCloud: pdf.brandCloud,
    docTitle: r.title,
    generatedBy: pdf.generatedBy,
    website: pdf.website,
    business: pdf.business,
    store: pdf.store,
    period: pdf.period,
    date: pdf.date,
    generatedAt: pdf.generatedAt,
    timezone: pdf.timezone,
    currency: pdf.currency,
    reportingPeriod: pdf.reportingPeriod,
    periodLabel: pdf.periodLabel,
    reportingSource: pdf.reportingSource,
    reportingScope: pdf.reportingScope,
    financialSummaryTitle: r.summaryRefundedGross,
    unpaidTitle: r.summaryUnpaidCancels,
    paymentTitle: r.paymentAllocationTitle,
    eventsTitle: r.tabAll,
    noData: r.emptyHeadline,
    dash: r.dash,
    na: r.na,
    colWhen: r.colWhen,
    colType: r.colType,
    colReceipt: r.colReceipt,
    colCorrection: r.colCorrection,
    colReason: r.colReason,
    colRefunded: r.colRefunded,
    colEstimated: r.colEstimated,
    colDevice: r.colOriginDevice,
    colActor: r.colActor,
    ownerAuthorization: r.ownerAuthorization,
    summaryRefundedNet: r.summaryRefundedNet,
    paymentCash: t.receipts.paymentCash,
    paymentCard: t.receipts.paymentCard,
    paymentVoucher: t.receipts.paymentVoucher,
    paymentOther: t.receipts.paymentOther,
    paymentUnallocated: t.dashboard.live.financeUnallocated,
    paymentTotal: pdf.paymentTotal,
    typePartial: r.typePartial,
    typeFull: r.typeFull,
    typeUnpaid: r.typeUnpaid,
    summaryRefundedGross: r.summaryRefundedGross,
    summaryRefundEvents: r.summaryRefundEvents,
    summaryUnpaidCancels: r.summaryUnpaidCancels,
    summaryAffected: r.summaryAffectedReceipts,
  };
}

export type RefundsDocumentInput = {
  meta: DocumentMeta;
  labels: RefundsDocumentLabels;
  page: PortalRefundsResponse;
};

export function buildRefundsPdfFilename(
  periodLabel: string,
  generatedAt: Date,
): string {
  const stamp = generatedAt.toISOString().slice(0, 10);
  return `caisty-refunds-${sanitizeFilenamePart(periodLabel)}-${stamp}.pdf`;
}

export function exportRefundsPdf(input: RefundsDocumentInput): void {
  const { meta, labels, page } = input;
  const locale = meta.locale;
  const currency = page.summary.currency || meta.currency;
  const money = (minor: number | null | undefined) =>
    minor == null || !Number.isFinite(minor)
      ? labels.dash
      : formatDocumentMoney(minor, currency, locale);

  const pdf = new CaistyPdfDocument({ orientation: "landscape" });
  pdf.setFooterLabels({
    generatedBy: labels.generatedBy,
    website: labels.website,
  });
  pdf.drawBrandHeader(labels.brandCloud, labels.docTitle);
  pdf.drawMetaBlock(meta, labels, { includeDate: true });

  pdf.drawSectionTitle(labels.financialSummaryTitle, { reserve: 40 });
  pdf.drawKeyValueRows([
    [labels.summaryRefundedGross, money(page.summary.confirmedRefundedGrossMinor)],
    [labels.summaryRefundedNet, money(page.summary.confirmedRefundedNetMinor)],
    ["VAT", money(page.summary.confirmedRefundedVatMinor)],
    [labels.summaryRefundEvents, String(page.summary.confirmedRefundEventCount)],
    [labels.summaryAffected, String(page.summary.distinctAffectedReceipts)],
    [labels.summaryUnpaidCancels, String(page.summary.unpaidCancellationCount)],
  ]);

  pdf.drawSectionTitle(labels.paymentTitle, { reserve: 36 });
  pdf.drawKeyValueRows([
    [labels.paymentCash, money(page.summary.payments.cashMinor)],
    [labels.paymentCard, money(page.summary.payments.cardMinor)],
    [labels.paymentVoucher, money(page.summary.payments.voucherMinor)],
    [labels.paymentOther, money(page.summary.payments.otherMinor)],
    [labels.paymentUnallocated, money(page.summary.payments.unallocatedMinor)],
    [labels.paymentTotal, money(page.summary.payments.totalMinor)],
  ]);

  const typeLabel = (eventType: string) => {
    if (eventType === "partial_refund") return labels.typePartial;
    if (eventType === "full_refund") return labels.typeFull;
    if (eventType === "unpaid_cancellation") return labels.typeUnpaid;
    return eventType;
  };

  pdf.drawSectionTitle(labels.eventsTitle, { reserve: 42 });
  pdf.drawTable({
    head: [
      labels.colWhen,
      labels.colType,
      labels.colReceipt,
      labels.colCorrection,
      labels.colReason,
      labels.colRefunded,
      labels.colEstimated,
      labels.colDevice,
      labels.colActor,
    ],
    body: page.events.map((event) => {
      const when = new Date(event.occurredAt);
      return [
        Number.isNaN(when.getTime())
          ? labels.dash
          : formatDocumentDateTime(when, locale, page.timezone),
        typeLabel(event.eventType),
        event.receiptNumber || event.localOrderId || labels.dash,
        event.correctionDisplayReference || labels.na,
        event.reason || labels.dash,
        event.financialApplicable
          ? money(event.refundedGrossMinor)
          : labels.na,
        event.kind === "unpaid_cancellation"
          ? money(event.estimatedOrderGrossMinor)
          : labels.na,
        event.originDeviceName || labels.dash,
        refundActorLabel(event, labels.ownerAuthorization) || labels.dash,
      ];
    }),
    emptyMessage: labels.noData,
    minReserve: 28,
    columnStyles: {
      0: { cellWidth: 32, overflow: "linebreak" },
      1: { cellWidth: 28, overflow: "linebreak" },
      2: { cellWidth: 36, overflow: "linebreak" },
      3: { cellWidth: 38, overflow: "linebreak" },
      4: { cellWidth: 30, overflow: "linebreak" },
      5: { cellWidth: 28, halign: "right", overflow: "linebreak" },
      6: { cellWidth: 28, halign: "right", overflow: "linebreak" },
      7: { cellWidth: 28, overflow: "linebreak" },
      8: { cellWidth: 28, overflow: "linebreak" },
    },
  });

  pdf.save(buildRefundsPdfFilename(meta.label, meta.generatedAt));
}
