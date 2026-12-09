import { CaistyPdfDocument } from "./baseDocument";
import { buildReportsPdfModel } from "./buildReportsPdfModel";
import { sanitizeFilenamePart } from "./formatters";
import type { ReportsDocumentInput } from "./types";

export function buildReportsPdfFilename(
  periodLabel: string,
  generatedAt: Date,
): string {
  const stamp = generatedAt.toISOString().slice(0, 10);
  return `caisty-reports-${sanitizeFilenamePart(periodLabel)}-${stamp}.pdf`;
}

export function exportReportsPdf(input: ReportsDocumentInput): void {
  const { meta, labels } = input;
  const model = buildReportsPdfModel(input);

  const pdf = new CaistyPdfDocument({ locale: meta.locale, currency: meta.currency });
  pdf.setFooterLabels({
    generatedBy: labels.generatedBy,
    website: labels.website,
  });

  pdf.drawBrandHeader(labels.brandCloud, labels.docTitle);
  pdf.drawMetaBlock(meta, labels, { includeDate: true });

  pdf.drawSectionTitle(labels.financialSummaryTitle, { reserve: 48 });
  pdf.drawKeyValueRows(model.financialSummary);

  pdf.drawSectionTitle(labels.revenueBreakdownTitle, { reserve: 28 });
  pdf.drawKeyValueRows(model.revenueBreakdown);

  pdf.drawSectionTitle(labels.ordersBreakdownTitle, { reserve: 28 });
  pdf.drawKeyValueRows(model.ordersBreakdown);

  pdf.drawSectionTitle(labels.paymentMatrixTitle, { reserve: 42 });
  pdf.drawTable({
    head: model.paymentMatrix.head,
    body: model.paymentMatrix.body,
    emptyMessage: model.paymentMatrix.emptyMessage,
    minReserve: 28,
  });
  pdf.drawMutedNote(model.paymentNotice);

  pdf.drawSectionTitle(labels.taxMatrixTitle, { reserve: 42 });
  pdf.drawTable({
    head: model.taxMatrix.head,
    body: model.taxMatrix.body,
    emptyMessage: model.taxMatrix.emptyMessage,
    minReserve: 28,
  });
  if (model.taxNotice) {
    pdf.drawMutedNote(model.taxNotice);
  }

  pdf.drawSectionTitle(labels.paymentOnlineTitle, { reserve: 36 });
  if (model.onlineRevenueHeader) {
    pdf.drawKeyValueRows([model.onlineRevenueHeader]);
    pdf.drawMutedNote(model.onlinePaymentInfo);
  } else {
    pdf.drawMutedNote(labels.dash);
  }
  pdf.drawKeyValueRows(model.onlinePaymentSummary);

  if (model.businessTrends.length > 0) {
    pdf.drawSectionTitle(labels.businessTrends, { reserve: 32 });
    pdf.drawKeyValueRows(model.businessTrends);
  }

  pdf.drawSectionTitle(labels.periodBucketsTitle, { reserve: 42 });
  pdf.drawTable({
    head: model.periodBuckets.head,
    body: model.periodBuckets.body,
    emptyMessage: model.periodBuckets.emptyMessage,
    minReserve: 28,
  });

  pdf.drawSectionTitle(labels.productStatsTitle, { reserve: 42 });
  pdf.drawTable({
    head: model.productStats.head,
    body: model.productStats.body,
    emptyMessage: model.productStats.emptyMessage,
    minReserve: 28,
  });

  pdf.save(buildReportsPdfFilename(meta.label, meta.generatedAt));
}
