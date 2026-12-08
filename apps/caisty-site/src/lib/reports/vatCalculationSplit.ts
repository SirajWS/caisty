/**
 * TAX.LEGACY.1 — VAT totals split by calculation version for reports,
 * dashboard, PDF and CSV. Values are the stored sums from Cloud
 * (`vatByCalculation`); nothing is recalculated or restated. Shown only when
 * the period contains legacy receipts (version 1 or not recorded). One
 * currency per report: amounts are never combined across currencies.
 */
import type { PortalPosFinancialSummary, PortalVatByCalculation } from "../portalApi";

export type VatCalculationSplitRow = {
  id: "vat_inclusive" | "vat_legacy";
  calculation: "inclusive" | "legacy";
  originalMinor: number;
  refundedMinor: number;
  adjustedMinor: number;
  originalReceiptCount: number;
  refundedEventCount: number;
};

function isSplit(value: unknown): value is PortalVatByCalculation {
  const v = value as PortalVatByCalculation | undefined;
  const ok = (b: unknown) =>
    Boolean(b) &&
    typeof b === "object" &&
    Number.isFinite((b as { vatMinor?: unknown }).vatMinor) &&
    Number.isFinite((b as { receiptCount?: unknown }).receiptCount);
  return Boolean(v) && ok(v!.inclusive) && ok(v!.legacy);
}

export function hasLegacyVat(finance: PortalPosFinancialSummary | null | undefined): boolean {
  return Boolean(finance?.legacyVatPresent);
}

export function vatCalculationSplit(
  finance: PortalPosFinancialSummary | null | undefined,
): VatCalculationSplitRow[] {
  if (!finance || !hasLegacyVat(finance)) return [];
  const original = finance.original.vatByCalculation;
  const refunded = finance.refunded.vatByCalculation;
  if (!isSplit(original) || !isSplit(refunded)) return [];
  return (["inclusive", "legacy"] as const).map((calculation) => ({
    id: calculation === "inclusive" ? "vat_inclusive" : "vat_legacy",
    calculation,
    originalMinor: original[calculation].vatMinor,
    refundedMinor: refunded[calculation].vatMinor,
    adjustedMinor: original[calculation].vatMinor - refunded[calculation].vatMinor,
    originalReceiptCount: original[calculation].receiptCount,
    refundedEventCount: refunded[calculation].receiptCount,
  }));
}

export function vatSplitLabel(
  row: VatCalculationSplitRow,
  labels: { taxVatInclusive: string; taxVatLegacy: string },
): string {
  const template = row.calculation === "inclusive" ? labels.taxVatInclusive : labels.taxVatLegacy;
  return template.replace("{{count}}", String(row.originalReceiptCount));
}
