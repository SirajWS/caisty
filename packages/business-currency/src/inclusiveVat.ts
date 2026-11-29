/**
 * TAX.1b — Inclusive VAT on integer minor units.
 *
 * Customer-facing POS prices are already gross. Version 2 extracts VAT from
 * that gross; it does not add VAT on top.
 *
 * VAT = round(grossMinor × taxRateBps / (10000 + taxRateBps))
 * Net = grossMinor − VAT
 *
 * This module is pure and dependency-free. Cloud API imports
 * `@caisty/business-currency` via the monorepo path. Caisty-Pos is a separate
 * Git repository and must not import this workspace package. TAX.1c should
 * copy these functions into POS (`src/lib/inclusiveVat.js`) and keep tests in
 * lockstep until a later, explicitly approved shared-publish path exists.
 *
 * Do not call this helper from checkout, Cloud ingest, or refund execution in
 * TAX.1b. Do not recalculate historical receipts.
 */

import { isPosMoneyInteger, POS_MONEY_INT32_MAX } from "./catalog";

/** Basis-point denominator: 1900 bps = 19%. */
export const TAX_RATE_BPS_SCALE = 10_000;

/** Matches catalog `taxRateBps` validation (0% … 1000%). */
export const TAX_RATE_BPS_MAX = 100_000;

/**
 * Version 1: historical POS `round(gross × rate)` additive extraction.
 * Version 2: inclusive extraction implemented here.
 * Unknown / missing versions must not be coerced to 1 without provenance.
 */
export const FINANCIAL_CALCULATION_VERSION = {
  LEGACY_ADDITIVE: 1,
  INCLUSIVE: 2,
} as const;

export type FinancialCalculationVersion =
  (typeof FINANCIAL_CALCULATION_VERSION)[keyof typeof FINANCIAL_CALCULATION_VERSION];

export type InclusiveVatErrorCode =
  | "invalid_gross"
  | "invalid_tax_rate"
  | "invalid_discount"
  | "invalid_quantity"
  | "invalid_allocation"
  | "overflow"
  | "unknown_version";

export type InclusiveVatOk<T> = { ok: true } & T;
export type InclusiveVatErr = { ok: false; code: InclusiveVatErrorCode; message: string };
export type InclusiveVatResult<T> = InclusiveVatOk<T> | InclusiveVatErr;

export type InclusiveBreakdown = {
  grossMinor: number;
  taxMinor: number;
  netMinor: number;
  taxRateBps: number;
};

function fail(code: InclusiveVatErrorCode, message: string): InclusiveVatErr {
  return { ok: false, code, message };
}

function isNonNegativeMoney(value: unknown): value is number {
  return isPosMoneyInteger(value) && value >= 0;
}

function isTaxRateBps(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= TAX_RATE_BPS_MAX;
}

/**
 * Half-up integer division of (a × b) / d for non-negative values.
 * Uses BigInt so POS int32 × tax bps cannot overflow IEEE-754 integers.
 */
export function roundMulDiv(a: number, b: number, d: number): InclusiveVatResult<{ value: number }> {
  if (!Number.isInteger(a) || !Number.isInteger(b) || !Number.isInteger(d) || a < 0 || b < 0 || d <= 0) {
    return fail("overflow", "roundMulDiv requires non-negative integers and a positive divisor.");
  }
  const numer = BigInt(a) * BigInt(b);
  const denom = BigInt(d);
  const quotient = numer / denom;
  const remainder = numer % denom;
  const rounded = remainder * 2n >= denom ? quotient + 1n : quotient;
  if (rounded > BigInt(POS_MONEY_INT32_MAX)) {
    return fail("overflow", "Result exceeds POS integer money range.");
  }
  return { ok: true, value: Number(rounded) };
}

export function isKnownFinancialCalculationVersion(
  value: unknown,
): value is FinancialCalculationVersion {
  return (
    value === FINANCIAL_CALCULATION_VERSION.LEGACY_ADDITIVE ||
    value === FINANCIAL_CALCULATION_VERSION.INCLUSIVE
  );
}

/**
 * Parse an optional POS/Cloud financialCalculationVersion.
 * Omitted (`undefined`) means unknown provenance and stays null.
 * Only explicit integers 1 and 2 are accepted. Strings, floats, 0, 3+, and
 * JSON null are rejected so unknown history is never coerced to version 1.
 */
export function parseFinancialCalculationVersion(
  value: unknown,
): InclusiveVatResult<{ version: FinancialCalculationVersion | null; omitted: boolean }> {
  if (value === undefined) {
    return { ok: true, version: null, omitted: true };
  }
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return fail(
      "unknown_version",
      "financialCalculationVersion must be omitted or an integer 1 or 2.",
    );
  }
  if (!isKnownFinancialCalculationVersion(value)) {
    return fail(
      "unknown_version",
      "financialCalculationVersion must be 1 (legacy additive) or 2 (inclusive).",
    );
  }
  return { ok: true, version: value, omitted: false };
}

/**
 * Version 2 inclusive extraction. Missing taxRateBps is rejected, never defaulted to 19%.
 * taxRateBps 0 is valid (zero-rated).
 */
export function extractInclusiveVat(input: {
  grossMinor: unknown;
  taxRateBps: unknown;
}): InclusiveVatResult<InclusiveBreakdown> {
  if (!isNonNegativeMoney(input.grossMinor)) {
    return fail("invalid_gross", "grossMinor must be a non-negative POS integer minor amount.");
  }
  if (!isTaxRateBps(input.taxRateBps)) {
    return fail(
      "invalid_tax_rate",
      "taxRateBps must be an integer between 0 and 100000 inclusive. Missing rates are not defaulted.",
    );
  }
  const grossMinor = input.grossMinor;
  const taxRateBps = input.taxRateBps;
  if (grossMinor === 0 || taxRateBps === 0) {
    return { ok: true, grossMinor, taxMinor: 0, netMinor: grossMinor, taxRateBps };
  }
  const divided = roundMulDiv(grossMinor, taxRateBps, TAX_RATE_BPS_SCALE + taxRateBps);
  if (!divided.ok) return divided;
  const taxMinor = divided.value;
  const netMinor = grossMinor - taxMinor;
  if (!isNonNegativeMoney(netMinor)) {
    return fail("overflow", "Inclusive VAT net is out of POS integer money range.");
  }
  return { ok: true, grossMinor, taxMinor, netMinor, taxRateBps };
}

/**
 * Historical fixture only. Matches TAX.1a POS cart: VAT = round(gross × bps / 10000).
 * Do not use for new sales or to rewrite stored receipts.
 */
export function extractLegacyAdditiveVat(input: {
  grossMinor: unknown;
  taxRateBps: unknown;
}): InclusiveVatResult<InclusiveBreakdown> {
  if (!isNonNegativeMoney(input.grossMinor)) {
    return fail("invalid_gross", "grossMinor must be a non-negative POS integer minor amount.");
  }
  if (!isTaxRateBps(input.taxRateBps)) {
    return fail("invalid_tax_rate", "taxRateBps must be an integer between 0 and 100000 inclusive.");
  }
  const grossMinor = input.grossMinor;
  const taxRateBps = input.taxRateBps;
  const divided = roundMulDiv(grossMinor, taxRateBps, TAX_RATE_BPS_SCALE);
  if (!divided.ok) return divided;
  const taxMinor = Math.min(divided.value, grossMinor);
  return { ok: true, grossMinor, taxMinor, netMinor: grossMinor - taxMinor, taxRateBps };
}

export type InclusiveVatLineInput = {
  lineIndex: number;
  discountedGrossMinor: unknown;
  taxRateBps: unknown;
};

export type InclusiveVatLine = InclusiveBreakdown & { lineIndex: number };

/**
 * Each line keeps its own rate. Receipt totals are the sum of independently
 * rounded line amounts. Rounding is never dumped onto a last line of a
 * different tax rate. Same-rate lines may therefore not equal one extract of
 * the combined gross; refunds must allocate stored receipt/line amounts.
 */
export function extractInclusiveVatLines(
  lines: InclusiveVatLineInput[],
): InclusiveVatResult<{
  lines: InclusiveVatLine[];
  grossMinor: number;
  taxMinor: number;
  netMinor: number;
}> {
  if (!Array.isArray(lines)) {
    return fail("invalid_allocation", "lines must be an array.");
  }
  const out: InclusiveVatLine[] = [];
  let grossMinor = 0;
  let taxMinor = 0;
  let netMinor = 0;
  for (const line of lines) {
    if (!Number.isInteger(line?.lineIndex) || line.lineIndex < 0) {
      return fail("invalid_allocation", "lineIndex must be a non-negative integer.");
    }
    const extracted = extractInclusiveVat({
      grossMinor: line.discountedGrossMinor,
      taxRateBps: line.taxRateBps,
    });
    if (!extracted.ok) return extracted;
    out.push({ lineIndex: line.lineIndex, ...extracted });
    grossMinor += extracted.grossMinor;
    taxMinor += extracted.taxMinor;
    netMinor += extracted.netMinor;
  }
  if (!isNonNegativeMoney(grossMinor) || !isNonNegativeMoney(taxMinor) || !isNonNegativeMoney(netMinor)) {
    return fail("overflow", "Line VAT totals exceed POS integer money range.");
  }
  if (grossMinor !== netMinor + taxMinor) {
    return fail("overflow", "Line VAT totals do not satisfy gross = net + VAT.");
  }
  return { ok: true, lines: out, grossMinor, taxMinor, netMinor };
}

/** Percent-of-gross discount in basis points (1000 = 10%). */
export function applyBpsDiscount(
  grossMinor: unknown,
  discountBps: unknown,
): InclusiveVatResult<{ originalGrossMinor: number; discountMinor: number; afterDiscountMinor: number }> {
  if (!isNonNegativeMoney(grossMinor)) {
    return fail("invalid_gross", "grossMinor must be a non-negative POS integer minor amount.");
  }
  if (!isTaxRateBps(discountBps)) {
    return fail("invalid_discount", "discountBps must be an integer between 0 and 100000 inclusive.");
  }
  const divided = roundMulDiv(grossMinor, discountBps, TAX_RATE_BPS_SCALE);
  if (!divided.ok) return divided;
  const discountMinor = Math.min(divided.value, grossMinor);
  return {
    ok: true,
    originalGrossMinor: grossMinor,
    discountMinor,
    afterDiscountMinor: grossMinor - discountMinor,
  };
}

/**
 * Largest-remainder allocation of an integer total across integer weights.
 * Same policy as POS cart / Cloud refund cart-discount shares: floor then
 * give leftover units to the largest fractional remainders, stable by index.
 */
export function allocateLargestRemainder(
  totalMinor: unknown,
  weights: unknown,
): InclusiveVatResult<{ shares: number[] }> {
  if (!isNonNegativeMoney(totalMinor)) {
    return fail("invalid_discount", "Allocation total must be a non-negative POS integer minor amount.");
  }
  if (!Array.isArray(weights) || weights.some((w) => !isNonNegativeMoney(w))) {
    return fail("invalid_discount", "Allocation weights must be non-negative POS integer amounts.");
  }
  const numericWeights = weights as number[];
  if (numericWeights.length === 0) {
    return totalMinor === 0
      ? { ok: true, shares: [] }
      : fail("invalid_discount", "Cannot allocate a positive total onto zero lines.");
  }
  const sum = numericWeights.reduce((s, w) => s + w, 0);
  if (sum < 0 || !isNonNegativeMoney(sum)) {
    return fail("overflow", "Allocation weight sum exceeds POS integer money range.");
  }
  if (totalMinor === 0 || sum === 0) {
    return { ok: true, shares: numericWeights.map(() => 0) };
  }
  const T = BigInt(totalMinor);
  const S = BigInt(sum);
  const floors: number[] = [];
  const fracs: Array<{ i: number; rem: bigint }> = [];
  let assigned = 0n;
  for (let i = 0; i < numericWeights.length; i += 1) {
    const product = T * BigInt(numericWeights[i] ?? 0);
    const floor = product / S;
    floors.push(Number(floor));
    assigned += floor;
    fracs.push({ i, rem: product % S });
  }
  let leftover = T - assigned;
  fracs.sort((a, b) => {
    if (a.rem === b.rem) return a.i - b.i;
    return a.rem > b.rem ? -1 : 1;
  });
  const shares = [...floors];
  for (const { i } of fracs) {
    if (leftover <= 0n) break;
    shares[i] = (shares[i] ?? 0) + 1;
    leftover -= 1n;
  }
  const shareSum = shares.reduce((s, n) => s + n, 0);
  if (shareSum !== totalMinor) {
    return fail("overflow", "Largest-remainder shares must sum to the allocated total.");
  }
  return { ok: true, shares };
}

export type DiscountedVatLineInput = {
  lineIndex: number;
  originalGrossMinor: unknown;
  itemDiscountBps?: unknown;
  taxRateBps: unknown;
};

/**
 * Audited order: original line gross → item discount → cart discount shares →
 * inclusive VAT on discounted gross. Paid gross is independent of the VAT formula.
 */
export function buildInclusiveReceiptFromDiscountedLines(input: {
  lines: DiscountedVatLineInput[];
  cartDiscountMinor?: unknown;
}): InclusiveVatResult<{
  lines: Array<
    InclusiveVatLine & {
      originalGrossMinor: number;
      itemDiscountMinor: number;
      cartDiscountMinor: number;
      discountedGrossMinor: number;
    }
  >;
  originalGrossMinor: number;
  itemDiscountMinor: number;
  cartDiscountMinor: number;
  grossMinor: number;
  taxMinor: number;
  netMinor: number;
}> {
  const lines = Array.isArray(input.lines) ? input.lines : [];
  const cartDiscountMinor = input.cartDiscountMinor ?? 0;
  if (!isNonNegativeMoney(cartDiscountMinor)) {
    return fail("invalid_discount", "cartDiscountMinor must be a non-negative POS integer minor amount.");
  }

  const afterItem: Array<{
    lineIndex: number;
    originalGrossMinor: number;
    itemDiscountMinor: number;
    afterItemMinor: number;
    taxRateBps: number;
  }> = [];

  for (const line of lines) {
    if (!Number.isInteger(line?.lineIndex) || line.lineIndex < 0) {
      return fail("invalid_allocation", "lineIndex must be a non-negative integer.");
    }
    if (!isNonNegativeMoney(line.originalGrossMinor)) {
      return fail("invalid_gross", "originalGrossMinor must be a non-negative POS integer minor amount.");
    }
    const itemDiscountBps = line.itemDiscountBps ?? 0;
    const discounted = applyBpsDiscount(line.originalGrossMinor, itemDiscountBps);
    if (!discounted.ok) return discounted;
    if (!isTaxRateBps(line.taxRateBps)) {
      return fail(
        "invalid_tax_rate",
        "taxRateBps must be an integer between 0 and 100000 inclusive. Missing rates are not defaulted.",
      );
    }
    afterItem.push({
      lineIndex: line.lineIndex,
      originalGrossMinor: line.originalGrossMinor,
      itemDiscountMinor: discounted.discountMinor,
      afterItemMinor: discounted.afterDiscountMinor,
      taxRateBps: line.taxRateBps,
    });
  }

  const afterItemSum = afterItem.reduce((s, line) => s + line.afterItemMinor, 0);
  if (!isNonNegativeMoney(afterItemSum)) {
    return fail("overflow", "After-item gross exceeds POS integer money range.");
  }
  const cart = Math.min(cartDiscountMinor, afterItemSum);
  const allocated = allocateLargestRemainder(
    cart,
    afterItem.map((line) => line.afterItemMinor),
  );
  if (!allocated.ok) return allocated;

  const vatLines: InclusiveVatLineInput[] = afterItem.map((line, i) => ({
    lineIndex: line.lineIndex,
    discountedGrossMinor: Math.max(0, line.afterItemMinor - (allocated.shares[i] ?? 0)),
    taxRateBps: line.taxRateBps,
  }));
  const vat = extractInclusiveVatLines(vatLines);
  if (!vat.ok) return vat;

  const detailed: Array<
    InclusiveVatLine & {
      originalGrossMinor: number;
      itemDiscountMinor: number;
      cartDiscountMinor: number;
      discountedGrossMinor: number;
    }
  > = [];
  for (let i = 0; i < afterItem.length; i += 1) {
    const line = afterItem[i];
    const vatLine = vat.lines[i];
    if (!line || !vatLine) {
      return fail("invalid_allocation", "Inclusive VAT line alignment failed.");
    }
    detailed.push({
      ...vatLine,
      originalGrossMinor: line.originalGrossMinor,
      itemDiscountMinor: line.itemDiscountMinor,
      cartDiscountMinor: allocated.shares[i] ?? 0,
      discountedGrossMinor: vatLine.grossMinor,
    });
  }

  return {
    ok: true,
    lines: detailed,
    originalGrossMinor: afterItem.reduce((s, line) => s + line.originalGrossMinor, 0),
    itemDiscountMinor: afterItem.reduce((s, line) => s + line.itemDiscountMinor, 0),
    cartDiscountMinor: cart,
    grossMinor: vat.grossMinor,
    taxMinor: vat.taxMinor,
    netMinor: vat.netMinor,
  };
}

export type StoredFinancialShare = {
  grossMinor: number;
  taxMinor: number;
  netMinor: number;
  requestQty: number;
  remainingQtyAfter: number;
  exhaustsRemaining: boolean;
};

/**
 * Allocate a quantity slice of a stored original (gross, tax, net).
 * Non-final slices use half-up proportional gross and tax; net = gross − tax.
 * The slice that exhausts remaining quantity takes leftover stored amounts so
 * sequential refunds reconcile to the original, not to independently extracted VAT.
 */
export function allocateStoredFinancialShare(input: {
  remainingGrossMinor: unknown;
  remainingTaxMinor: unknown;
  remainingNetMinor: unknown;
  remainingQty: unknown;
  requestQty: unknown;
}): InclusiveVatResult<StoredFinancialShare> {
  if (
    !isNonNegativeMoney(input.remainingGrossMinor) ||
    !isNonNegativeMoney(input.remainingTaxMinor) ||
    !isNonNegativeMoney(input.remainingNetMinor)
  ) {
    return fail("invalid_allocation", "Remaining financial amounts must be non-negative POS integers.");
  }
  if (input.remainingGrossMinor !== input.remainingNetMinor + input.remainingTaxMinor) {
    return fail("invalid_allocation", "Remaining amounts must satisfy gross = net + VAT.");
  }
  const remainingQty = Number(input.remainingQty);
  const requestQty = Number(input.requestQty);
  if (!(remainingQty > 0) || !Number.isFinite(remainingQty)) {
    return fail("invalid_quantity", "remainingQty must be a finite number greater than 0.");
  }
  if (!(requestQty > 0) || !Number.isFinite(requestQty)) {
    return fail("invalid_quantity", "requestQty must be a finite number greater than 0.");
  }
  if (requestQty - remainingQty > 1e-9) {
    return fail("invalid_quantity", "requestQty exceeds remainingQty.");
  }

  const exhaustsRemaining = remainingQty - requestQty <= 1e-9;
  if (exhaustsRemaining) {
    return {
      ok: true,
      grossMinor: input.remainingGrossMinor,
      taxMinor: input.remainingTaxMinor,
      netMinor: input.remainingNetMinor,
      requestQty,
      remainingQtyAfter: 0,
      exhaustsRemaining: true,
    };
  }

  const qtyNumer = scaleQtyToInt(requestQty);
  const qtyDenom = scaleQtyToInt(remainingQty);
  if (!qtyNumer.ok) return qtyNumer;
  if (!qtyDenom.ok) return qtyDenom;

  const grossAlloc = roundMulDiv(input.remainingGrossMinor, qtyNumer.value, qtyDenom.value);
  const taxAlloc = roundMulDiv(input.remainingTaxMinor, qtyNumer.value, qtyDenom.value);
  if (!grossAlloc.ok) return grossAlloc;
  if (!taxAlloc.ok) return taxAlloc;

  const grossMinor = Math.min(grossAlloc.value, input.remainingGrossMinor);
  const taxMinor = Math.min(taxAlloc.value, input.remainingTaxMinor, grossMinor);

  return {
    ok: true,
    grossMinor,
    taxMinor,
    netMinor: grossMinor - taxMinor,
    requestQty,
    remainingQtyAfter: remainingQty - requestQty,
    exhaustsRemaining: false,
  };
}

function scaleQtyToInt(qty: number): InclusiveVatResult<{ value: number }> {
  const scaled = Math.round(qty * 1000);
  if (!Number.isSafeInteger(scaled) || scaled <= 0) {
    return fail("invalid_quantity", "Quantity cannot be scaled to a positive integer milliquantity.");
  }
  return { ok: true, value: scaled };
}
