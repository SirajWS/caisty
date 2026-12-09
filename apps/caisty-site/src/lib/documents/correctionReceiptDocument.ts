import { CaistyPdfDocument } from "./baseDocument";
import {
  buildCorrectionReceiptPdfModel,
  type CorrectionReceiptDocumentLabels,
} from "./buildCorrectionReceiptPdfModel";
import type { DocumentMeta } from "./types";
import type { PortalCorrectionReceiptDocument } from "../portalApi";
import { buildCorrectionPdfFilename } from "../receipts/correctionDocuments";

export type CorrectionReceiptDocumentInput = {
  meta: DocumentMeta;
  labels: CorrectionReceiptDocumentLabels;
  document: PortalCorrectionReceiptDocument;
};

export function renderCorrectionReceiptPdf(input: CorrectionReceiptDocumentInput): {
  pdf: CaistyPdfDocument;
  filename: string;
  model: ReturnType<typeof buildCorrectionReceiptPdfModel>;
} {
  const model = buildCorrectionReceiptPdfModel(input);
  const { meta, labels, document } = input;
  const pdf = new CaistyPdfDocument({ locale: meta.locale, currency: meta.currency });
  pdf.setFooterLabels({
    generatedBy: labels.generatedBy,
    website: labels.website,
  });

  pdf.drawBrandHeader(
    labels.brandCloud,
    `${labels.docTitle} · ${model.classification}`,
  );
  pdf.drawMetaBlock(meta, labels, { includeDate: true });

  pdf.drawSectionTitle(model.title);
  pdf.drawKeyValueRows([
    [labels.compactReference, model.compactReference],
    ...model.header.slice(1),
  ]);

  pdf.drawSectionTitle(labels.itemsTitle);
  pdf.drawTable({
    head: model.products.head,
    body: model.products.body,
    emptyMessage: model.products.empty,
  });

  pdf.drawSectionTitle(labels.totalsTitle);
  pdf.drawKeyValueRows(model.totals);

  pdf.drawSectionTitle(labels.additionalTitle);
  pdf.drawKeyValueRows(model.additional);

  for (const notice of model.notices) {
    pdf.drawMutedNote(notice);
  }

  const filename = buildCorrectionPdfFilename(
    document.originalReceiptNumber,
    document.correctionDocumentId,
  );
  return { pdf, filename, model };
}

export function exportCorrectionReceiptPdf(
  input: CorrectionReceiptDocumentInput,
): string {
  const { pdf, filename } = renderCorrectionReceiptPdf(input);
  pdf.save(filename);
  return filename;
}

export { buildCorrectionReceiptPdfModel };
export type { CorrectionReceiptDocumentLabels };
