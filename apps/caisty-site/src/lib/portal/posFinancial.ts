import type { PortalPosFinancialSummary } from "../portalApi";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPayments(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const payments = value as Record<string, unknown>;
  return (
    isFiniteNumber(payments.cashMinor) &&
    isFiniteNumber(payments.cardMinor) &&
    isFiniteNumber(payments.voucherMinor) &&
    isFiniteNumber(payments.otherMinor) &&
    isFiniteNumber(payments.unallocatedMinor)
  );
}

function isLayer(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const layer = value as Record<string, unknown>;
  return (
    isFiniteNumber(layer.grossMinor) &&
    isFiniteNumber(layer.netMinor) &&
    isFiniteNumber(layer.vatMinor) &&
    isPayments(layer.payments)
  );
}

/** Authoritative POS reporting payload; rejects missing or malformed objects. */
export function readPortalPosFinancial(
  value: unknown,
): PortalPosFinancialSummary | null {
  if (!value || typeof value !== "object") return null;
  const finance = value as PortalPosFinancialSummary;
  if (typeof finance.currency !== "string" || !finance.currency.trim()) {
    return null;
  }
  if (!isLayer(finance.original) || !isLayer(finance.refunded) || !isLayer(finance.adjusted)) {
    return null;
  }
  if (!isFiniteNumber(finance.original.receiptCount)) return null;
  if (!isFiniteNumber(finance.refunded.confirmedEventCount)) return null;
  if (!isFiniteNumber(finance.averageOriginalReceiptMinor)) return null;
  if (!finance.counts || typeof finance.counts !== "object") return null;
  if (
    !isFiniteNumber(finance.counts.fullyRefundedReceiptCount) ||
    !isFiniteNumber(finance.counts.partiallyRefundedReceiptCount) ||
    !isFiniteNumber(finance.counts.confirmedRefundEventCount)
  ) {
    return null;
  }
  if (!finance.exclusions || typeof finance.exclusions !== "object") return null;
  if (
    !isFiniteNumber(finance.exclusions.foreignCurrency) ||
    !isFiniteNumber(finance.exclusions.missingCurrency) ||
    !isFiniteNumber(finance.exclusions.unsupportedCurrency) ||
    !isFiniteNumber(finance.exclusions.invalidFinancial) ||
    !isFiniteNumber(finance.exclusions.inconsistentCurrency)
  ) {
    return null;
  }
  return finance;
}
