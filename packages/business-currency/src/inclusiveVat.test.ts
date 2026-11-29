import { describe, expect, it } from "vitest";
import { POS_MONEY_INT32_MAX } from "./catalog";
import {
  FINANCIAL_CALCULATION_VERSION,
  allocateLargestRemainder,
  allocateStoredFinancialShare,
  applyBpsDiscount,
  buildInclusiveReceiptFromDiscountedLines,
  extractInclusiveVat,
  extractInclusiveVatLines,
  extractLegacyAdditiveVat,
  isKnownFinancialCalculationVersion,
  parseFinancialCalculationVersion,
  roundMulDiv,
} from "./inclusiveVat";

function expectIdentity(row: { grossMinor: number; taxMinor: number; netMinor: number }) {
  expect(row.grossMinor).toBe(row.netMinor + row.taxMinor);
}

describe("financial calculation versions", () => {
  it("names version 1 legacy additive and version 2 inclusive", () => {
    expect(FINANCIAL_CALCULATION_VERSION.LEGACY_ADDITIVE).toBe(1);
    expect(FINANCIAL_CALCULATION_VERSION.INCLUSIVE).toBe(2);
    expect(isKnownFinancialCalculationVersion(1)).toBe(true);
    expect(isKnownFinancialCalculationVersion(2)).toBe(true);
    expect(isKnownFinancialCalculationVersion(undefined)).toBe(false);
    expect(isKnownFinancialCalculationVersion(0)).toBe(false);
    expect(isKnownFinancialCalculationVersion("1")).toBe(false);
  });

  it("treats an omitted version as unknown instead of coercing it to 1", () => {
    expect(parseFinancialCalculationVersion(undefined)).toEqual({
      ok: true,
      version: null,
      omitted: true,
    });
    expect(parseFinancialCalculationVersion(1)).toEqual({
      ok: true,
      version: 1,
      omitted: false,
    });
    expect(parseFinancialCalculationVersion(2)).toEqual({
      ok: true,
      version: 2,
      omitted: false,
    });
    expect(parseFinancialCalculationVersion(null).ok).toBe(false);
    expect(parseFinancialCalculationVersion("1").ok).toBe(false);
    expect(parseFinancialCalculationVersion(3).ok).toBe(false);
    expect(parseFinancialCalculationVersion(1.5).ok).toBe(false);
  });
});

describe("inclusive VAT examples", () => {
  it("extracts TND millimes for 14000 at 19%", () => {
    const result = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(result).toEqual({
      ok: true,
      grossMinor: 14000,
      taxMinor: 2235,
      netMinor: 11765,
      taxRateBps: 1900,
    });
  });

  it("extracts TND millimes for 7000 at 19%", () => {
    const result = extractInclusiveVat({ grossMinor: 7000, taxRateBps: 1900 });
    expect(result).toMatchObject({ ok: true, taxMinor: 1118, netMinor: 5882, grossMinor: 7000 });
  });

  it("extracts TND millimes for 1500 at 19%", () => {
    const result = extractInclusiveVat({ grossMinor: 1500, taxRateBps: 1900 });
    expect(result).toMatchObject({ ok: true, taxMinor: 239, netMinor: 1261, grossMinor: 1500 });
  });

  it("extracts EUR cents for 11900 at 19%", () => {
    const result = extractInclusiveVat({ grossMinor: 11900, taxRateBps: 1900 });
    expect(result).toMatchObject({ ok: true, taxMinor: 1900, netMinor: 10000, grossMinor: 11900 });
  });

  it("keeps zero-rated gross unchanged", () => {
    const result = extractInclusiveVat({ grossMinor: 1000, taxRateBps: 0 });
    expect(result).toMatchObject({ ok: true, taxMinor: 0, netMinor: 1000, grossMinor: 1000 });
  });

  it("uses the same millime math for LYD as for TND", () => {
    const tnd = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    const lyd = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(tnd).toEqual(lyd);
  });

  it("is deterministic when repeated", () => {
    const first = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    const second = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(first).toEqual(second);
  });

  it("preserves the 29 November merchant amounts as legacy fixtures only", () => {
    const legacy = extractLegacyAdditiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(legacy).toMatchObject({
      ok: true,
      grossMinor: 14000,
      taxMinor: 2660,
      netMinor: 11340,
    });
    const inclusive = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(inclusive.ok && inclusive.taxMinor).toBe(2235);
    expect(legacy.ok && legacy.taxMinor).not.toBe(inclusive.ok && inclusive.taxMinor);
  });
});

describe("invalid inputs", () => {
  it("rejects missing tax rates instead of defaulting to 19%", () => {
    expect(extractInclusiveVat({ grossMinor: 14000, taxRateBps: null }).ok).toBe(false);
    expect(extractInclusiveVat({ grossMinor: 14000, taxRateBps: undefined }).ok).toBe(false);
    expect(extractInclusiveVat({ grossMinor: 14000, taxRateBps: "" }).ok).toBe(false);
  });

  it("rejects negative, fractional, and non-integer money or rates", () => {
    expect(extractInclusiveVat({ grossMinor: -1, taxRateBps: 1900 }).code).toBe("invalid_gross");
    expect(extractInclusiveVat({ grossMinor: 1.5, taxRateBps: 1900 }).code).toBe("invalid_gross");
    expect(extractInclusiveVat({ grossMinor: 1000, taxRateBps: -1 }).code).toBe("invalid_tax_rate");
    expect(extractInclusiveVat({ grossMinor: 1000, taxRateBps: 19.5 }).code).toBe("invalid_tax_rate");
    expect(extractInclusiveVat({ grossMinor: 1000, taxRateBps: 100001 }).code).toBe("invalid_tax_rate");
    expect(roundMulDiv(-1, 1, 1).ok).toBe(false);
  });

  it("rejects overflow beyond POS int32 money", () => {
    expect(extractInclusiveVat({ grossMinor: POS_MONEY_INT32_MAX + 1, taxRateBps: 0 }).ok).toBe(
      false,
    );
    expect(roundMulDiv(POS_MONEY_INT32_MAX, POS_MONEY_INT32_MAX, 1).code).toBe("overflow");
  });

  it("extracts VAT for large int32-safe amounts with BigInt rounding", () => {
    const result = extractInclusiveVat({ grossMinor: 1_000_000_000, taxRateBps: 1900 });
    const expected = roundMulDiv(1_000_000_000, 1900, 11_900);
    expect(result.ok).toBe(true);
    expect(expected.ok).toBe(true);
    if (!result.ok || !expected.ok) return;
    expectIdentity(result);
    expect(result.taxMinor).toBe(expected.value);
  });
});

describe("multiple VAT rates", () => {
  it("keeps 0%, 7%, 13%, and 19% as independent line rates", () => {
    const result = extractInclusiveVatLines([
      { lineIndex: 0, discountedGrossMinor: 1000, taxRateBps: 0 },
      { lineIndex: 1, discountedGrossMinor: 1000, taxRateBps: 700 },
      { lineIndex: 2, discountedGrossMinor: 1000, taxRateBps: 1300 },
      { lineIndex: 3, discountedGrossMinor: 1000, taxRateBps: 1900 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines.map((line) => line.taxRateBps)).toEqual([0, 700, 1300, 1900]);
    expect(result.grossMinor).toBe(4000);
    expect(result.taxMinor).toBe(result.lines.reduce((s, line) => s + line.taxMinor, 0));
    expect(result.netMinor).toBe(result.lines.reduce((s, line) => s + line.netMinor, 0));
    expectIdentity(result);
    for (const line of result.lines) expectIdentity(line);
  });

  it("does not force two independently rounded 7000 lines to equal one 14000 line", () => {
    const two = extractInclusiveVatLines([
      { lineIndex: 0, discountedGrossMinor: 7000, taxRateBps: 1900 },
      { lineIndex: 1, discountedGrossMinor: 7000, taxRateBps: 1900 },
    ]);
    const one = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(two.ok && two.taxMinor).toBe(2236);
    expect(one.ok && one.taxMinor).toBe(2235);
  });
});

describe("discounts", () => {
  it("does not change paid gross when extracting VAT after discounts", () => {
    const receipt = buildInclusiveReceiptFromDiscountedLines({
      lines: [{ lineIndex: 0, originalGrossMinor: 14000, taxRateBps: 1900 }],
      cartDiscountMinor: 0,
    });
    expect(receipt.ok && receipt.grossMinor).toBe(14000);
    expect(receipt.ok && receipt.taxMinor).toBe(2235);
  });

  it("applies item discount then inclusive VAT on the reduced gross", () => {
    const receipt = buildInclusiveReceiptFromDiscountedLines({
      lines: [{ lineIndex: 0, originalGrossMinor: 14000, itemDiscountBps: 1000, taxRateBps: 1900 }],
    });
    expect(receipt.ok).toBe(true);
    if (!receipt.ok) return;
    expect(receipt.itemDiscountMinor).toBe(1400);
    expect(receipt.grossMinor).toBe(12600);
    const vat = extractInclusiveVat({ grossMinor: 12600, taxRateBps: 1900 });
    expect(vat.ok && receipt.taxMinor).toBe(vat.ok && vat.taxMinor);
    expectIdentity(receipt);
  });

  it("allocates cart discount with largest remainder then extracts VAT", () => {
    const shares = allocateLargestRemainder(100, [70, 30]);
    expect(shares).toEqual({ ok: true, shares: [70, 30] });
    const receipt = buildInclusiveReceiptFromDiscountedLines({
      lines: [
        { lineIndex: 0, originalGrossMinor: 7000, taxRateBps: 1900 },
        { lineIndex: 1, originalGrossMinor: 7000, taxRateBps: 0 },
      ],
      cartDiscountMinor: 100,
    });
    expect(receipt.ok).toBe(true);
    if (!receipt.ok) return;
    expect(receipt.cartDiscountMinor).toBe(100);
    expect(receipt.grossMinor).toBe(13900);
    expect(receipt.lines[0]?.taxRateBps).toBe(1900);
    expect(receipt.lines[1]?.taxRateBps).toBe(0);
    expect(receipt.lines[1]?.taxMinor).toBe(0);
    expectIdentity(receipt);
  });

  it("caps combined discounts at the original gross and allows a zero-priced line", () => {
    const receipt = buildInclusiveReceiptFromDiscountedLines({
      lines: [
        { lineIndex: 0, originalGrossMinor: 1000, itemDiscountBps: 5000, taxRateBps: 1900 },
        { lineIndex: 1, originalGrossMinor: 0, taxRateBps: 1900 },
      ],
      cartDiscountMinor: 10_000,
    });
    expect(receipt.ok).toBe(true);
    if (!receipt.ok) return;
    expect(receipt.grossMinor).toBe(0);
    expect(receipt.taxMinor).toBe(0);
    expect(receipt.netMinor).toBe(0);
  });

  it("rejects a percent discount that is not an integer bps value", () => {
    expect(applyBpsDiscount(1000, 12.5).ok).toBe(false);
  });
});

describe("stored refund allocation", () => {
  it("reconciles two sequential one-item refunds to stored 14000 / 2235 / 11765", () => {
    const original = extractInclusiveVat({ grossMinor: 14000, taxRateBps: 1900 });
    expect(original.ok && original.taxMinor).toBe(2235);

    const first = allocateStoredFinancialShare({
      remainingGrossMinor: 14000,
      remainingTaxMinor: 2235,
      remainingNetMinor: 11765,
      remainingQty: 2,
      requestQty: 1,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.grossMinor).toBe(7000);
    expect(first.taxMinor).not.toBe(1118 + 1118);
    expectIdentity(first);

    const second = allocateStoredFinancialShare({
      remainingGrossMinor: 14000 - first.grossMinor,
      remainingTaxMinor: 2235 - first.taxMinor,
      remainingNetMinor: 11765 - first.netMinor,
      remainingQty: 1,
      requestQty: 1,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.exhaustsRemaining).toBe(true);
    expect(first.grossMinor + second.grossMinor).toBe(14000);
    expect(first.taxMinor + second.taxMinor).toBe(2235);
    expect(first.netMinor + second.netMinor).toBe(11765);
    expect(first.taxMinor + second.taxMinor).not.toBe(2236);
  });

  it("does not use independent 7000-millime VAT extracts for those two refunds", () => {
    const independent = extractInclusiveVat({ grossMinor: 7000, taxRateBps: 1900 });
    expect(independent.ok && independent.taxMinor).toBe(1118);
    const first = allocateStoredFinancialShare({
      remainingGrossMinor: 14000,
      remainingTaxMinor: 2235,
      remainingNetMinor: 11765,
      remainingQty: 2,
      requestQty: 1,
    });
    const second = allocateStoredFinancialShare({
      remainingGrossMinor: first.ok ? 14000 - first.grossMinor : 0,
      remainingTaxMinor: first.ok ? 2235 - first.taxMinor : 0,
      remainingNetMinor: first.ok ? 11765 - first.netMinor : 0,
      remainingQty: 1,
      requestQty: 1,
    });
    expect(first.ok && second.ok && first.taxMinor + second.taxMinor).toBe(2235);
    expect(independent.ok && independent.taxMinor * 2).toBe(2236);
  });

  it("rejects a request that exceeds remaining quantity", () => {
    const result = allocateStoredFinancialShare({
      remainingGrossMinor: 7000,
      remainingTaxMinor: 1117,
      remainingNetMinor: 5883,
      remainingQty: 1,
      requestQty: 2,
    });
    expect(result.ok).toBe(false);
  });
});
