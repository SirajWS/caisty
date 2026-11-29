import { describe, expect, it } from "vitest";
import { extractInclusiveVat } from "./inclusiveVat";
import {
  validateOriginalLineFinancial,
  validateOriginalReceiptFinancials,
} from "./originalLineSnapshot";

function line(
  overrides: Partial<{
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
  }> = {},
) {
  const vat = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
  if (!vat.ok) throw new Error("fixture vat");
  return {
    lineIndex: 0,
    originalLineId: "line-a",
    sku: "BRG",
    productName: "Burger",
    quantity: 2,
    unitPriceMinor: 7000,
    preDiscountGrossMinor: 14000,
    itemDiscountMinor: 0,
    allocatedCartDiscountMinor: 0,
    finalGrossMinor: 14000,
    taxMinor: vat.taxMinor,
    netMinor: vat.netMinor,
    taxRateBps: 1900,
    ...overrides,
  };
}

describe("original line financial snapshots", () => {
  it("fixture A: one TND line qty 2 at 7000 / 19% stores 14000 / 2235 / 11765", () => {
    const result = validateOriginalLineFinancial(line(), { requireInclusiveVat: true });
    expect(result).toMatchObject({
      ok: true,
      finalGrossMinor: 14000,
      taxMinor: 2235,
      netMinor: 11765,
      itemDiscountMinor: 0,
      allocatedCartDiscountMinor: 0,
    });
    const receipt = validateOriginalReceiptFinancials(result.ok ? [result] : [], {
      grossMinor: 14000,
      netMinor: 11765,
      taxMinor: 2235,
    });
    expect(receipt.ok).toBe(true);
  });

  it("fixture B: 0/7/13/19 keep independent line VAT and sum to the receipt", () => {
    const rates = [0, 700, 1300, 1900];
    const lines = rates.map((taxRateBps, lineIndex) => {
      const vat = extractInclusiveVat({ grossMinor: 1000, taxRateBps });
      if (!vat.ok) throw new Error("vat");
      return validateOriginalLineFinancial(
        line({
          lineIndex,
          originalLineId: `line-${lineIndex}`,
          quantity: 1,
          unitPriceMinor: 1000,
          preDiscountGrossMinor: 1000,
          finalGrossMinor: 1000,
          taxMinor: vat.taxMinor,
          netMinor: vat.netMinor,
          taxRateBps,
        }),
        { requireInclusiveVat: true },
      );
    });
    expect(lines.every((row) => row.ok)).toBe(true);
    const okLines = lines.flatMap((row) => (row.ok ? [row] : []));
    const gross = okLines.reduce((s, row) => s + row.finalGrossMinor, 0);
    const tax = okLines.reduce((s, row) => s + row.taxMinor, 0);
    const net = okLines.reduce((s, row) => s + row.netMinor, 0);
    expect(okLines.map((row) => row.taxRateBps)).toEqual([0, 700, 1300, 1900]);
    expect(okLines[0]?.taxMinor).toBe(0);
    const receipt = validateOriginalReceiptFinancials(okLines, {
      grossMinor: gross,
      netMinor: net,
      taxMinor: tax,
    });
    expect(receipt.ok).toBe(true);
    expect(tax).toBe(okLines.reduce((s, row) => s + row.taxMinor, 0));
  });

  it("fixture C: item, cart, combined, full, and zero-priced discounts stay consistent", () => {
    const itemVat = extractInclusiveVat({ grossMinor: 12600, taxRateBps: 1900 });
    expect(itemVat.ok).toBe(true);
    if (!itemVat.ok) return;
    const item = validateOriginalLineFinancial(
      line({
        itemDiscountMinor: 1400,
        finalGrossMinor: 12600,
        taxMinor: itemVat.taxMinor,
        netMinor: itemVat.netMinor,
      }),
      { requireInclusiveVat: true },
    );
    expect(item.ok).toBe(true);

    const cartVat = extractInclusiveVat({ grossMinor: 13900, taxRateBps: 1900 });
    expect(cartVat.ok).toBe(true);
    if (!cartVat.ok) return;
    const cart = validateOriginalLineFinancial(
      line({
        allocatedCartDiscountMinor: 100,
        finalGrossMinor: 13900,
        taxMinor: cartVat.taxMinor,
        netMinor: cartVat.netMinor,
      }),
      { requireInclusiveVat: true },
    );
    expect(cart.ok).toBe(true);

    const combinedVat = extractInclusiveVat({ grossMinor: 12500, taxRateBps: 1900 });
    expect(combinedVat.ok).toBe(true);
    if (!combinedVat.ok) return;
    const combined = validateOriginalLineFinancial(
      line({
        itemDiscountMinor: 1400,
        allocatedCartDiscountMinor: 100,
        finalGrossMinor: 12500,
        taxMinor: combinedVat.taxMinor,
        netMinor: combinedVat.netMinor,
      }),
      { requireInclusiveVat: true },
    );
    expect(combined.ok).toBe(true);

    const full = validateOriginalLineFinancial(
      line({
        itemDiscountMinor: 14000,
        finalGrossMinor: 0,
        taxMinor: 0,
        netMinor: 0,
      }),
      { requireInclusiveVat: true },
    );
    expect(full.ok).toBe(true);

    const zero = validateOriginalLineFinancial(
      line({
        quantity: 1,
        unitPriceMinor: 0,
        preDiscountGrossMinor: 0,
        finalGrossMinor: 0,
        taxMinor: 0,
        netMinor: 0,
      }),
      { requireInclusiveVat: true },
    );
    expect(zero.ok).toBe(true);
  });

  it("fixture D: two 7000 lines store 1118+1118 and qty 2 stores 2235", () => {
    const half = extractInclusiveVat({ grossMinor: 7000, taxRateBps: 1900 });
    expect(half.ok && half.taxMinor).toBe(1118);
    const first = validateOriginalLineFinancial(
      line({
        quantity: 1,
        unitPriceMinor: 7000,
        preDiscountGrossMinor: 7000,
        finalGrossMinor: 7000,
        taxMinor: 1118,
        netMinor: 5882,
        originalLineId: "a",
      }),
      { requireInclusiveVat: true },
    );
    const second = validateOriginalLineFinancial(
      line({
        lineIndex: 1,
        quantity: 1,
        unitPriceMinor: 7000,
        preDiscountGrossMinor: 7000,
        finalGrossMinor: 7000,
        taxMinor: 1118,
        netMinor: 5882,
        originalLineId: "b",
      }),
      { requireInclusiveVat: true },
    );
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    const two = validateOriginalReceiptFinancials([first, second], {
      grossMinor: 14000,
      netMinor: 11764,
      taxMinor: 2236,
    });
    expect(two.ok).toBe(true);
    const one = validateOriginalLineFinancial(line(), { requireInclusiveVat: true });
    expect(one.ok && one.taxMinor).toBe(2235);
  });

  it("fixture E: fractional quantity 1.5 is stored exactly", () => {
    const vat = extractInclusiveVat({ grossMinor: 10500, taxRateBps: 1900 });
    expect(vat.ok).toBe(true);
    if (!vat.ok) return;
    const result = validateOriginalLineFinancial(
      line({
        quantity: 1.5,
        unitPriceMinor: 7000,
        preDiscountGrossMinor: 10500,
        finalGrossMinor: 10500,
        taxMinor: vat.taxMinor,
        netMinor: vat.netMinor,
      }),
      { requireInclusiveVat: true },
    );
    expect(result.ok && result.quantity).toBe(1.5);
    expect(result.ok && result.finalGrossMinor).toBe(10500);
  });

  it("rejects duplicate identities, missing tax, and irreconcilable totals", () => {
    const ok = validateOriginalLineFinancial(line(), { requireInclusiveVat: true });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(
      validateOriginalReceiptFinancials([ok, { ...ok, originalLineId: "other" }], {
        grossMinor: 28000,
        netMinor: 23530,
        taxMinor: 4470,
      }).ok,
    ).toBe(false);
    expect(
      validateOriginalReceiptFinancials([ok, { ...ok, lineIndex: 1, originalLineId: "line-a" }], {
        grossMinor: 28000,
        netMinor: 23530,
        taxMinor: 4470,
      }).ok,
    ).toBe(false);
    expect(validateOriginalLineFinancial(line({ taxRateBps: undefined }), { requireInclusiveVat: true }).ok).toBe(
      false,
    );
    expect(
      validateOriginalLineFinancial(line({ taxMinor: 2660, netMinor: 11340 }), { requireInclusiveVat: true }).ok,
    ).toBe(false);
  });
});
