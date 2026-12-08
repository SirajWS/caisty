/**
 * RECEIPT.CONSISTENCY.1a — Business Portal side of the shared receipt
 * presentation rules (same rules as the POS `receiptPresentation.js`):
 * money only from stored Cloud values; the VAT breakdown only when the stored
 * data proves it; a discount only when it is recorded or provably zero.
 *
 * TAX.LEGACY.1: legacy receipts (financialCalculationVersion 1 or not
 * recorded) show their stored VAT "as recorded" and never a per-rate
 * breakdown (their stored VAT was computed as gross × rate).
 */

export type ReceiptVatRow = {
  rateBps: number;
  netCents: number;
  taxCents: number;
  grossCents: number;
};

export type ReceiptVatBreakdown =
  | { available: true; rows: ReceiptVatRow[]; legacy: false }
  | { available: false; rows: []; legacy: boolean };

export type ReceiptDiscount =
  | { known: true; cents: number }
  | { known: false; cents: null };

type LineLike = {
  quantity?: number | string | null;
  unitPriceCents?: number | null;
  lineTotalCents?: number | null;
  taxRateBps?: number | null;
};

type AuthoritativeLineLike = {
  taxRateBps?: number | null;
  netCents?: number | null;
  taxCents?: number | null;
  itemDiscountCents?: number | null;
  cartDiscountCents?: number | null;
};

export type ReceiptPresentationInput = {
  netCents: number;
  taxCents: number;
  grossCents: number;
  items?: LineLike[] | null;
  authoritativeOriginalLines?: AuthoritativeLineLike[] | null;
  /** 2 = inclusive; 1 or null/absent = legacy (never inferred). */
  financialCalculationVersion?: number | null;
};

/** TAX.LEGACY.1: legacy VAT calculation (version 1 or not recorded). */
export function isLegacyVatReceipt(receipt: {
  financialCalculationVersion?: number | null;
}): boolean {
  return receipt.financialCalculationVersion !== 2;
}

const isInt = (value: unknown): value is number => Number.isInteger(value);

export function receiptVatBreakdown(
  receipt: ReceiptPresentationInput,
): ReceiptVatBreakdown {
  if (isLegacyVatReceipt(receipt)) {
    return { available: false, rows: [], legacy: true };
  }
  const unavailable: ReceiptVatBreakdown = { available: false, rows: [], legacy: false };
  const authoritative = receipt.authoritativeOriginalLines ?? [];
  const lines: Array<{ taxRateBps?: number | null }> = authoritative.length
    ? authoritative
    : (receipt.items ?? []);
  if (!lines.length || lines.some((line) => !isInt(line.taxRateBps))) {
    return unavailable;
  }
  const rates = [...new Set(lines.map((line) => line.taxRateBps as number))];
  if (rates.length === 1) {
    return {
      available: true,
      legacy: false,
      rows: [
        {
          rateBps: rates[0],
          netCents: receipt.netCents,
          taxCents: receipt.taxCents,
          grossCents: receipt.grossCents,
        },
      ],
    };
  }
  if (!authoritative.length) return unavailable;
  const byRate = new Map<number, { net: number; tax: number }>();
  for (const line of authoritative) {
    if (!isInt(line.netCents) || !isInt(line.taxCents)) return unavailable;
    const row = byRate.get(line.taxRateBps as number) ?? { net: 0, tax: 0 };
    row.net += line.netCents;
    row.tax += line.taxCents;
    byRate.set(line.taxRateBps as number, row);
  }
  const rows = [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rateBps, row]) => ({
      rateBps,
      netCents: row.net,
      taxCents: row.tax,
      grossCents: row.net + row.tax,
    }));
  const sumNet = rows.reduce((sum, row) => sum + row.netCents, 0);
  const sumTax = rows.reduce((sum, row) => sum + row.taxCents, 0);
  if (sumNet !== receipt.netCents || sumTax !== receipt.taxCents) {
    return unavailable;
  }
  return { available: true, rows, legacy: false };
}

export function receiptDiscount(
  receipt: ReceiptPresentationInput,
): ReceiptDiscount {
  const unknown: ReceiptDiscount = { known: false, cents: null };
  const authoritative = receipt.authoritativeOriginalLines ?? [];
  if (authoritative.length) {
    let sum = 0;
    for (const line of authoritative) {
      if (!isInt(line.itemDiscountCents) || !isInt(line.cartDiscountCents)) {
        return unknown;
      }
      sum += line.itemDiscountCents + line.cartDiscountCents;
    }
    return { known: true, cents: sum };
  }
  const items = receipt.items ?? [];
  if (!items.length) return unknown;
  let sum = 0;
  for (const line of items) {
    const qty = Number(line.quantity);
    if (!isInt(line.unitPriceCents) || !Number.isInteger(qty)) return unknown;
    sum += line.unitPriceCents * qty;
  }
  return sum === receipt.grossCents ? { known: true, cents: 0 } : unknown;
}

/** "19 %" without float noise. */
export function vatRateLabel(rateBps: number): string {
  const pct = rateBps / 100;
  return `${
    Number.isInteger(pct)
      ? pct
      : pct.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
  } %`;
}
