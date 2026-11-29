/**
 * TAX.1d.1 — Validate immutable original line financial snapshots.
 *
 * Version 2 receipts must supply independently rounded line amounts.
 * The Cloud stores those amounts; it does not repair or re-extract them.
 */

import { isPosMoneyInteger } from "./catalog";
import {
  extractInclusiveVat,
  TAX_RATE_BPS_MAX,
  type InclusiveVatErr,
  type InclusiveVatResult,
} from "./inclusiveVat";
import { parsePosSyncQuantity } from "./quantity";

export type OriginalLineFinancial = {
  lineIndex: number;
  originalLineId: string | null;
  sku: string | null;
  productName: string | null;
  quantity: number;
  unitPriceMinor: number;
  preDiscountGrossMinor: number;
  itemDiscountMinor: number;
  allocatedCartDiscountMinor: number;
  finalGrossMinor: number;
  taxMinor: number;
  netMinor: number;
  taxRateBps: number;
};

function fail(code: InclusiveVatErr["code"], message: string): InclusiveVatErr {
  return { ok: false, code, message };
}

function isNonNegativeMoney(value: unknown): value is number {
  return isPosMoneyInteger(value) && value >= 0;
}

function isTaxRateBps(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= TAX_RATE_BPS_MAX;
}

function optionalText(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function validateOriginalLineFinancial(
  input: {
    lineIndex: unknown;
    originalLineId?: unknown;
    sku?: unknown;
    productName?: unknown;
    quantity: unknown;
    unitPriceMinor: unknown;
    preDiscountGrossMinor: unknown;
    itemDiscountMinor: unknown;
    allocatedCartDiscountMinor: unknown;
    finalGrossMinor: unknown;
    taxMinor: unknown;
    netMinor: unknown;
    taxRateBps: unknown;
  },
  options: { requireInclusiveVat: boolean },
): InclusiveVatResult<OriginalLineFinancial> {
  if (
    typeof input.lineIndex !== "number" ||
    !Number.isInteger(input.lineIndex) ||
    input.lineIndex < 0
  ) {
    return fail("invalid_allocation", "lineIndex must be a non-negative integer.");
  }
  const lineIndex = input.lineIndex;
  if (input.originalLineId != null && typeof input.originalLineId !== "string") {
    return fail("invalid_allocation", "originalLineId must be a string when present.");
  }
  const quantity = parsePosSyncQuantity(input.quantity);
  if (!quantity.ok) return fail("invalid_quantity", quantity.error);
  if (!isNonNegativeMoney(input.unitPriceMinor)) {
    return fail("invalid_gross", "unitPriceMinor must be a non-negative integer minor amount.");
  }
  if (!isNonNegativeMoney(input.preDiscountGrossMinor)) {
    return fail("invalid_gross", "preDiscountGrossMinor must be a non-negative integer minor amount.");
  }
  if (!isNonNegativeMoney(input.itemDiscountMinor)) {
    return fail("invalid_discount", "itemDiscountMinor must be a non-negative integer minor amount.");
  }
  if (!isNonNegativeMoney(input.allocatedCartDiscountMinor)) {
    return fail("invalid_discount", "allocatedCartDiscountMinor must be a non-negative integer minor amount.");
  }
  if (!isNonNegativeMoney(input.finalGrossMinor)) {
    return fail("invalid_gross", "finalGrossMinor must be a non-negative integer minor amount.");
  }
  if (!isNonNegativeMoney(input.taxMinor) || !isNonNegativeMoney(input.netMinor)) {
    return fail("invalid_allocation", "taxMinor and netMinor must be non-negative integer minor amounts.");
  }
  if (!isTaxRateBps(input.taxRateBps)) {
    return fail(
      "invalid_tax_rate",
      `taxRateBps must be an integer between 0 and ${TAX_RATE_BPS_MAX}. Missing rates are not defaulted.`,
    );
  }

  const pre = input.preDiscountGrossMinor;
  const item = input.itemDiscountMinor;
  const cart = input.allocatedCartDiscountMinor;
  const finalGross = input.finalGrossMinor;
  if (item + cart > pre) {
    return fail("invalid_discount", "Discounts cannot exceed pre-discount gross.");
  }
  if (pre - item - cart !== finalGross) {
    return fail(
      "invalid_allocation",
      "preDiscountGrossMinor - itemDiscountMinor - allocatedCartDiscountMinor must equal finalGrossMinor.",
    );
  }
  if (input.netMinor + input.taxMinor !== finalGross) {
    return fail("invalid_allocation", "finalGrossMinor must equal netMinor + taxMinor.");
  }

  if (Number.isInteger(quantity.quantity)) {
    const expected = BigInt(input.unitPriceMinor) * BigInt(quantity.quantity);
    if (expected !== BigInt(pre)) {
      return fail(
        "invalid_gross",
        "Integer quantity × unitPriceMinor must equal preDiscountGrossMinor.",
      );
    }
  }

  if (options.requireInclusiveVat) {
    const extracted = extractInclusiveVat({
      grossMinor: finalGross,
      taxRateBps: input.taxRateBps,
    });
    if (!extracted.ok) return extracted;
    if (extracted.taxMinor !== input.taxMinor || extracted.netMinor !== input.netMinor) {
      return fail(
        "invalid_allocation",
        "Version 2 line VAT/net must match inclusive extraction of the discounted gross.",
      );
    }
  }

  return {
    ok: true,
    lineIndex,
    originalLineId: optionalText(input.originalLineId),
    sku: optionalText(input.sku),
    productName: optionalText(input.productName),
    quantity: quantity.quantity,
    unitPriceMinor: input.unitPriceMinor,
    preDiscountGrossMinor: pre,
    itemDiscountMinor: item,
    allocatedCartDiscountMinor: cart,
    finalGrossMinor: finalGross,
    taxMinor: input.taxMinor,
    netMinor: input.netMinor,
    taxRateBps: input.taxRateBps,
  };
}

export function validateOriginalReceiptFinancials(
  lines: OriginalLineFinancial[],
  receipt: { grossMinor: number; netMinor: number; taxMinor: number },
): InclusiveVatResult<{ lines: OriginalLineFinancial[] }> {
  if (!Array.isArray(lines) || lines.length === 0) {
    return fail("invalid_allocation", "Version 2 receipts require original line financial snapshots.");
  }
  const indexes = new Set<number>();
  const ids = new Set<string>();
  let gross = 0;
  let net = 0;
  let tax = 0;
  for (const line of lines) {
    if (indexes.has(line.lineIndex)) {
      return fail("invalid_allocation", "Duplicate original lineIndex is not allowed.");
    }
    indexes.add(line.lineIndex);
    if (line.originalLineId) {
      if (ids.has(line.originalLineId)) {
        return fail("invalid_allocation", "Duplicate originalLineId is not allowed.");
      }
      ids.add(line.originalLineId);
    }
    gross += line.finalGrossMinor;
    net += line.netMinor;
    tax += line.taxMinor;
  }
  if (!isNonNegativeMoney(gross) || !isNonNegativeMoney(net) || !isNonNegativeMoney(tax)) {
    return fail("overflow", "Line snapshot totals exceed POS integer money range.");
  }
  if (
    gross !== receipt.grossMinor ||
    net !== receipt.netMinor ||
    tax !== receipt.taxMinor
  ) {
    return fail(
      "invalid_allocation",
      "Sum of original line financials must equal receipt gross, net, and VAT.",
    );
  }
  return { ok: true, lines };
}
