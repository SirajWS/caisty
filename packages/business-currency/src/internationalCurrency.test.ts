// Core 1.0 International Edition — Cloud parity with the POS currency test
// (Caisty-Pos/src/lib/currencyInternational.test.js): same per-line minor
// amounts, same inclusive VAT, for 0, 2 and 3 decimal currencies.
import { describe, expect, it } from "vitest";

import {
  BUSINESS_CURRENCIES,
  BUSINESS_CURRENCY_PRECISION,
  getCurrencyPrecision,
  isSupportedBusinessCurrency,
} from "./catalog";
import { extractInclusiveVatLines } from "./inclusiveVat";
import { formatMinorUnits } from "./format";

const RATES = [1900, 700, 0];
const EXPECTED: Record<number, { gross: number[]; tax: number[] }> = {
  0: { gross: [12, 3, 5], tax: [2, 0, 0] },
  2: { gross: [1200, 330, 500], tax: [192, 22, 0] },
  3: { gross: [12000, 3300, 5000], tax: [1916, 216, 0] },
};

describe("Cloud currency catalog", () => {
  it("uses ISO 4217 precision for EUR, USD, MAD (2) and TND, LYD (3)", () => {
    expect(BUSINESS_CURRENCY_PRECISION).toMatchObject({ EUR: 2, USD: 2, MAD: 2, TND: 3, LYD: 3 });
  });

  it("supports 0, 2, 3 and 4 decimal ISO 4217 currencies (CURRENCY.INTL.1)", () => {
    expect(getCurrencyPrecision("JPY")).toBe(0);
    expect(getCurrencyPrecision("KRW")).toBe(0);
    expect(getCurrencyPrecision("KWD")).toBe(3);
    expect(getCurrencyPrecision("CLF")).toBe(4);
    expect(getCurrencyPrecision("eur")).toBe(2);
  });

  it("rejects unsupported or malformed codes explicitly", () => {
    for (const bad of ["", "XYZ", "XAU", "XTS", "EURO", "E", "HRK", null, undefined]) {
      expect(isSupportedBusinessCurrency(bad)).toBe(false);
      expect(getCurrencyPrecision(bad)).toBeNull();
    }
  });

  it("only uses ISO exponents 0, 2, 3 or 4 and keeps codes sorted", () => {
    for (const code of BUSINESS_CURRENCIES) {
      expect(code).toMatch(/^[A-Z]{3}$/);
      expect([0, 2, 3, 4]).toContain(BUSINESS_CURRENCY_PRECISION[code]);
    }
    expect([...BUSINESS_CURRENCIES].sort()).toEqual([...BUSINESS_CURRENCIES]);
  });
});

describe("inclusive VAT parity across 0, 2 and 3 decimals", () => {
  it.each([0, 2, 3])("precision %i: same per-line VAT as the POS", (precision) => {
    const exp = EXPECTED[precision];
    const out = extractInclusiveVatLines(
      exp.gross.map((discountedGrossMinor, lineIndex) => ({
        lineIndex,
        discountedGrossMinor,
        taxRateBps: RATES[lineIndex],
      })),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.lines.map((l) => l.taxMinor)).toEqual(exp.tax);
    const gross = exp.gross.reduce((s, n) => s + n, 0);
    const tax = exp.tax.reduce((s, n) => s + n, 0);
    expect(out).toMatchObject({ grossMinor: gross, taxMinor: tax, netMinor: gross - tax });
  });

  it("formats stored minor units with the currency's own precision", () => {
    expect(formatMinorUnits(12000, "TND", "en")).toContain("12.000");
    expect(formatMinorUnits(1200, "EUR", "en")).toContain("12.00");
  });
});
