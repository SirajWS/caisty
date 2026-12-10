import {
  fetchPortalCorrectionDocument,
  fetchPortalReceiptCorrections,
  PORTAL_CORRECTION_PAGE_MAX,
  type PortalCorrectionDocumentSummary,
  type PortalCorrectionReceiptDocument,
} from "../portalApi";
import { formatMinorUnits } from "../money/formatMinorUnits";
import { sanitizeFilenamePart } from "../documents/formatters";

/**
 * PDF.1 blocked Arabic correction PDFs because Helvetica cannot draw Arabic.
 * REPORTS.PDF.ARABIC.1 embeds Noto Sans Arabic with RTL layout, so every Portal language is supported.
 */
export function isPortalCorrectionPdfLocaleSupported(language: string): boolean {
  return ["en", "de", "fr", "ar", "it", "es", "pt"].includes(language);
}

export function compactCorrectionReference(eventId: string): string {
  const hex = eventId.replace(/-/g, "").slice(0, 8).toUpperCase();
  return hex ? `REF · ${hex}` : "REF";
}

export function formatCorrectionMinorUnits(
  amountMinor: number | null | undefined,
  currency: string,
  locale: string,
  unavailable: string,
): string {
  if (amountMinor == null || !Number.isInteger(amountMinor)) return unavailable;
  if (amountMinor === 0) return formatMinorUnits(0, currency, locale);
  return formatMinorUnits(-Math.abs(amountMinor), currency, locale);
}

export function formatStoredTaxRateBps(
  taxRateBps: number | null | undefined,
  unavailable: string,
): string {
  if (taxRateBps == null || !Number.isInteger(taxRateBps)) return unavailable;
  const percent = taxRateBps / 100;
  const digits = taxRateBps % 100 === 0 ? 0 : 2;
  return `${percent.toFixed(digits)}%`;
}

export function buildCorrectionPdfFilename(
  originalReceiptNumber: string | null | undefined,
  eventId: string,
): string {
  const receiptPart = sanitizeFilenamePart(originalReceiptNumber || "receipt");
  const eventPart = sanitizeFilenamePart(eventId);
  return `correction-${receiptPart}-${eventPart}.pdf`;
}

export async function fetchAllPortalReceiptCorrections(
  receiptId: string,
): Promise<{
  totalCount: number;
  corrections: PortalCorrectionDocumentSummary[];
}> {
  const corrections: PortalCorrectionDocumentSummary[] = [];
  let offset = 0;
  let totalCount = Number.POSITIVE_INFINITY;
  while (offset < totalCount) {
    const page = await fetchPortalReceiptCorrections(receiptId, {
      limit: PORTAL_CORRECTION_PAGE_MAX,
      offset,
    });
    totalCount = page.totalCount;
    corrections.push(...page.corrections);
    if (page.corrections.length === 0) break;
    offset += page.limit;
  }
  return { totalCount, corrections };
}

export async function loadCorrectionDocument(
  receiptId: string,
  eventId: string,
): Promise<PortalCorrectionReceiptDocument> {
  return fetchPortalCorrectionDocument(receiptId, eventId);
}
