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
  const pdf = new CaistyPdfDocument({ orientation: "landscape" });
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
    columnStyles: {
      0: { cellWidth: 40, overflow: "linebreak" }, // receipt id
      1: { cellWidth: 24, overflow: "linebreak" }, // date
      2: { cellWidth: 20, overflow: "linebreak" }, // time
      3: { cellWidth: 24, overflow: "linebreak" }, // device
      4: { cellWidth: 24, overflow: "linebreak" }, // cashier (EMP.SALES.1)
      5: { cellWidth: 22, overflow: "linebreak" }, // payment
      6: { cellWidth: 26, halign: "right", overflow: "linebreak" }, // original
      7: { cellWidth: 26, halign: "right", overflow: "linebreak" }, // refunded
      8: { cellWidth: 26, halign: "right", overflow: "linebreak" }, // remaining
      9: { cellWidth: 22, overflow: "linebreak" }, // status
      10: { cellWidth: 22, overflow: "linebreak" }, // fiscal
    },
  });

  pdf.save(buildReceiptsListPdfFilename(meta.label, meta.generatedAt));
}

export { buildReceiptsListPdfModel };
export type { ReceiptsListDocumentLabels };
