import { CaistyPdfDocument } from "./baseDocument";
import { buildReceiptsListPdfModel } from "./buildReceiptsListPdfModel";
import { sanitizeFilenamePart } from "./formatters";
import type { ReceiptsListDocumentLabels } from "./buildReceiptsListPdfModel";
import type { DocumentMeta } from "./types";
import type { PortalReceiptsResponse } from "../portalApi";

export type ReceiptsListDocumentInput = {
  meta: DocumentMeta;
  labels: ReceiptsListDocumentLabels;
  page: PortalReceiptsResponse;
};

export function buildReceiptsListPdfFilename(
  periodLabel: string,
  generatedAt: Date,
): string {
  const stamp = generatedAt.toISOString().slice(0, 10);
  return `caisty-receipts-${sanitizeFilenamePart(periodLabel)}-${stamp}.pdf`;
}

export function exportReceiptsListPdf(input: ReceiptsListDocumentInput): void {
  const model = buildReceiptsListPdfModel(input);
  const { meta, labels } = input;

  // Landscape keeps receipt identifiers and monetary columns readable.
  const pdf = new CaistyPdfDocument({ orientation: "landscape", locale: meta.locale, currency: meta.currency });
  pdf.setFooterLabels({
    generatedBy: labels.generatedBy,
    website: labels.website,
  });

  pdf.drawBrandHeader(labels.brandCloud, labels.docTitle);
  pdf.drawMetaBlock(meta, labels, { includeDate: true });

  pdf.drawSectionTitle(labels.receiptSummary, { reserve: 36 });
  pdf.drawKeyValueRows(model.summary);

  pdf.drawSectionTitle(labels.paymentSummary, { reserve: 36 });
  pdf.drawKeyValueRows(model.payments);

  pdf.drawSectionTitle(model.table.title, { reserve: 40 });
  pdf.drawTable({
    head: model.table.head,
    body: model.table.body,
    emptyMessage: model.table.empty,
    minReserve: 28,
    // REPORTS.PDF.LAYOUT.1: widths are computed by the table layout so that all 11 columns
    // (including the cashier name and fiscal status) fit the landscape content width; only
    // the alignment of the amount columns is declared here.
    columnStyles: {
      6: { halign: "right" }, // original
      7: { halign: "right" }, // refunded
      8: { halign: "right" }, // remaining
    },
  });

  pdf.save(buildReceiptsListPdfFilename(meta.label, meta.generatedAt));
}

export { buildReceiptsListPdfModel };
export type { ReceiptsListDocumentLabels };
