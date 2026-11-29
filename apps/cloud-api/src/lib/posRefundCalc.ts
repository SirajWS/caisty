/**
 * Line-based refund allocation from immutable original sale snapshots.
 *
 * Tax semantics (inherited, not a new fiscal engine):
 * POS records VAT as round(lineGrossAfterCart * taxRate) with net = gross - vat.
 * Refunds reverse stored receipt.grossCents / taxCents / line totals, never live prices.
 */

export type OriginalRefundLine = {
  lineIndex: number;
  productName: string | null;
  sku: string | null;
  originalQty: number;
  unitPriceCents: number;
  lineTotalCents: number;
  taxRateBps: number | null;
  afterCartCents: number;
  taxCents: number;
};

export type PreviousRefundLine = {
  lineIndex?: unknown;
  qty?: unknown;
  quantity?: unknown;
  amountCents?: unknown;
  taxCents?: unknown;
  netCents?: unknown;
};

export type PreviousRefundRow = {
  eventId?: string | null;
  amountCents?: unknown;
  taxCents?: unknown;
  lines?: PreviousRefundLine[];
};

export function allocateShare(
  totalMinor: number,
  qty: number,
  originalQtyValue: number,
): number {
  if (!Number.isInteger(totalMinor) || totalMinor < 0) return 0;
  const q = Number(qty);
  const orig = Number(originalQtyValue);
  if (!(orig > 0) || !(q > 0)) return 0;
  if (q >= orig - 1e-9) return totalMinor;
  return Math.round((totalMinor * q) / orig);
}

export function allocateCartDiscount(totalMinor: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!totalMinor || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (w / sum) * totalMinor);
  const floors = raw.map((x) => Math.floor(x));
  let remainder = totalMinor - floors.reduce((s, n) => s + n, 0);
  const order = raw
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac);
  const out = [...floors];
  for (const { i } of order) {
    if (remainder <= 0) break;
    out[i] += 1;
    remainder -= 1;
  }
  return out;
}

export function qtyExceeds(requested: number, remaining: number): boolean {
  return Number(requested) - Number(remaining) > 1e-9;
}

export function refundRowHasLineQty(row: PreviousRefundRow): boolean {
  return (row.lines || []).some((line) => {
    const qty = Number(line.qty ?? line.quantity);
    return Number.isFinite(qty) && qty > 0;
  });
}

export function previousHasAmbiguousLineQty(previous: PreviousRefundRow[] = []): boolean {
  return previous.some(
    (row) => (Number(row.amountCents) || 0) > 0 && !refundRowHasLineQty(row),
  );
}

export function sumPreviousRefundCents(previous: PreviousRefundRow[]): number {
  return previous.reduce((sum, row) => sum + (Number(row.amountCents) || 0), 0);
}

export function refundedQtyForLine(previous: PreviousRefundRow[], lineIndex: number): number {
  let qty = 0;
  for (const row of previous) {
    for (const line of row.lines || []) {
      if (Number(line.lineIndex) === Number(lineIndex)) {
        qty += Number(line.qty ?? line.quantity) || 0;
      }
    }
  }
  return qty;
}

export function taxRefundedFromPrevious(
  previous: PreviousRefundRow[],
  originalTaxCents: number,
  originalGrossCents: number,
): number {
  let tax = 0;
  let usedLineTax = false;
  for (const row of previous) {
    if (Number.isInteger(row.taxCents) && Number(row.taxCents) > 0) {
      tax += Number(row.taxCents);
      usedLineTax = true;
      continue;
    }
    for (const line of row.lines || []) {
      if (Number.isInteger(line.taxCents)) {
        tax += Number(line.taxCents);
        usedLineTax = true;
      }
    }
  }
  if (usedLineTax) return tax;
  if (originalGrossCents <= 0) return 0;
  const refunded = sumPreviousRefundCents(previous);
  return allocateShare(originalTaxCents, refunded, originalGrossCents);
}

export function buildOriginalLineSnapshots(input: {
  grossCents: number;
  taxCents: number;
  lines: Array<{
    lineIndex: number;
    productName?: string | null;
    sku?: string | null;
    quantity: number;
    unitPriceCents: number;
    lineTotalCents: number;
    taxRateBps?: number | null;
  }>;
}): OriginalRefundLine[] {
  const sorted = [...input.lines].sort((a, b) => a.lineIndex - b.lineIndex);
  const weights = sorted.map((line) => line.lineTotalCents);
  const sum = weights.reduce((s, n) => s + n, 0);
  const cartDiscount = Math.max(0, sum - input.grossCents);
  const shares = allocateCartDiscount(cartDiscount, weights);
  const afterCart = weights.map((gross, i) => Math.max(0, gross - shares[i]));
  const afterSum = afterCart.reduce((s, n) => s + n, 0);
  if (afterCart.length > 0 && afterSum !== input.grossCents) {
    afterCart[afterCart.length - 1] += input.grossCents - afterSum;
  }

  const detailed: OriginalRefundLine[] = sorted.map((line, i) => {
    const afterCartCents = afterCart[i] ?? 0;
    const taxRate = (Number(line.taxRateBps) || 0) / 10_000;
    return {
      lineIndex: line.lineIndex,
      productName: line.productName ?? null,
      sku: line.sku ?? null,
      originalQty: line.quantity,
      unitPriceCents: line.unitPriceCents,
      lineTotalCents: line.lineTotalCents,
      taxRateBps: line.taxRateBps ?? null,
      afterCartCents,
      taxCents: Math.round(afterCartCents * taxRate),
    };
  });

  const taxSum = detailed.reduce((s, line) => s + line.taxCents, 0);
  if (detailed.length > 0 && taxSum !== input.taxCents) {
    detailed[detailed.length - 1].taxCents += input.taxCents - taxSum;
  }
  return detailed;
}

export function remainingRefundable(input: {
  originalGrossCents: number;
  originalTaxCents: number;
  lines: OriginalRefundLine[];
  previous: PreviousRefundRow[];
}) {
  const refundedCents = sumPreviousRefundCents(input.previous);
  const remainingTotalMinor = Math.max(0, input.originalGrossCents - refundedCents);
  const remainingTaxMinor = Math.max(
    0,
    input.originalTaxCents -
      taxRefundedFromPrevious(input.previous, input.originalTaxCents, input.originalGrossCents),
  );
  const ambiguousLineQty = previousHasAmbiguousLineQty(input.previous);
  const lines = input.lines.map((line) => {
    const refundedQty = ambiguousLineQty
      ? 0
      : refundedQtyForLine(input.previous, line.lineIndex);
    const remainingQty = ambiguousLineQty
      ? 0
      : Math.max(0, line.originalQty - refundedQty);
    const remainingAmountMinor = allocateShare(
      line.afterCartCents,
      remainingQty,
      line.originalQty,
    );
    const remainingTax = allocateShare(line.taxCents, remainingQty, line.originalQty);
    return {
      ...line,
      refundedQty,
      remainingQty,
      remainingAmountMinor,
      remainingTaxMinor: remainingTax,
      remainingNetMinor: Math.max(0, remainingAmountMinor - remainingTax),
    };
  });
  return {
    remainingTotalMinor,
    remainingTaxMinor,
    remainingNetMinor: Math.max(0, remainingTotalMinor - remainingTaxMinor),
    ambiguousLineQty,
    lines,
    fullyRefunded: remainingTotalMinor <= 0,
  };
}

export type RefundLineSelection = { lineIndex: number; qty: number };

export type PreparedLineRefund =
  | {
      ok: true;
      full: boolean;
      amountCents: number;
      taxCents: number;
      netCents: number;
      lines: Array<{
        lineIndex: number;
        productName: string | null;
        qty: number;
        amountCents: number;
        taxCents: number;
        netCents: number;
      }>;
    }
  | {
      ok: false;
      code:
        | "nothing_selected"
        | "excess_qty"
        | "excess_amount"
        | "excess_tax"
        | "ambiguous_previous_qty"
        | "fully_refunded";
      message: string;
    };

export function prepareLineRefund(
  remaining: ReturnType<typeof remainingRefundable>,
  selections: RefundLineSelection[],
): PreparedLineRefund {
  if (remaining.fullyRefunded) {
    return {
      ok: false,
      code: "fully_refunded",
      message: "No refundable amount remains on this receipt.",
    };
  }
  if (remaining.ambiguousLineQty) {
    return {
      ok: false,
      code: "ambiguous_previous_qty",
      message:
        "Item quantities cannot be refunded because a previous refund recorded an amount without line quantities.",
    };
  }
  if (!selections.length) {
    return {
      ok: false,
      code: "nothing_selected",
      message: "Select at least one refundable item.",
    };
  }

  const selectedLines: Array<{
    lineIndex: number;
    productName: string | null;
    qty: number;
    amountCents: number;
    taxCents: number;
    netCents: number;
  }> = [];
  let amountCents = 0;
  let taxCents = 0;

  for (const sel of selections) {
    const line = remaining.lines.find((row) => row.lineIndex === Number(sel.lineIndex));
    if (!line) {
      return {
        ok: false,
        code: "excess_qty",
        message: "Refund quantity exceeds the remaining quantity.",
      };
    }
    const qty = Number(sel.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      return {
        ok: false,
        code: "excess_qty",
        message: "Refund quantity exceeds the remaining quantity.",
      };
    }
    if (qtyExceeds(qty, line.remainingQty)) {
      return {
        ok: false,
        code: "excess_qty",
        message: "Refund quantity exceeds the remaining quantity.",
      };
    }
    const lineAmount = allocateShare(line.remainingAmountMinor, qty, line.remainingQty);
    const lineTax = allocateShare(line.remainingTaxMinor, qty, line.remainingQty);
    amountCents += lineAmount;
    taxCents += lineTax;
    selectedLines.push({
      lineIndex: line.lineIndex,
      productName: line.productName,
      qty,
      amountCents: lineAmount,
      taxCents: lineTax,
      netCents: Math.max(0, lineAmount - lineTax),
    });
  }

  if (amountCents <= 0) {
    return {
      ok: false,
      code: "nothing_selected",
      message: "Select at least one refundable item.",
    };
  }
  if (amountCents > remaining.remainingTotalMinor) {
    return {
      ok: false,
      code: "excess_amount",
      message: "Refund amount exceeds the remaining paid amount.",
    };
  }
  if (taxCents > remaining.remainingTaxMinor) {
    return {
      ok: false,
      code: "excess_tax",
      message: "Refund tax correction exceeds the remaining tax amount.",
    };
  }

  return {
    ok: true,
    full: amountCents === remaining.remainingTotalMinor,
    amountCents,
    taxCents,
    netCents: Math.max(0, amountCents - taxCents),
    lines: selectedLines,
  };
}

export function allocateAmountOnlyTax(
  amountCents: number,
  remainingGrossCents: number,
  remainingTaxCents: number,
): number {
  if (amountCents >= remainingGrossCents) return remainingTaxCents;
  return allocateShare(remainingTaxCents, amountCents, remainingGrossCents);
}

export function canonicalizeQty(qty: number): string {
  return Number(qty).toFixed(3);
}

export function posLineRefundFingerprint(input: {
  receiptId: string;
  reasonCode: string;
  refundPaymentMethod: string;
  lines: Array<{ lineIndex: number; qty: number }>;
}): string {
  const lines = [...input.lines]
    .map((line) => `${Number(line.lineIndex)}:${canonicalizeQty(line.qty)}`)
    .sort()
    .join(",");
  return `pos_line|${input.receiptId}|${lines}|${input.reasonCode}|${input.refundPaymentMethod}`;
}

export function adminAmountRefundFingerprint(input: {
  receiptId: string;
  amountCents: number;
  reasonCode: string;
  refundPaymentMethod: string;
}): string {
  return `admin_amount|${input.receiptId}|${input.amountCents}|${input.reasonCode}|${input.refundPaymentMethod}`;
}
