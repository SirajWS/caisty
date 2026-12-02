import { describe, expect, it } from "vitest";
import { formatMoney } from "./format";
import { formatMoneyDE, formatPercentDE } from "./formatMoney";
import {
  containsNonLatinDigits,
  ensureLatinNumberingLocale,
  formatAdminDateTime,
} from "./latinDigits";

describe("I18N.1 admin Latin digits", () => {
  it("forces Latin numbering on locales", () => {
    expect(ensureLatinNumberingLocale("de-DE")).toBe("de-DE-u-nu-latn");
    expect(ensureLatinNumberingLocale("en-GB")).toBe("en-GB-u-nu-latn");
  });

  it("formats money and dates without non-Latin digits", () => {
    expect(containsNonLatinDigits(formatMoney(1999, "EUR"))).toBe(false);
    expect(containsNonLatinDigits(formatMoneyDE(123456))).toBe(false);
    expect(containsNonLatinDigits(formatPercentDE(19.5))).toBe(false);
    expect(
      containsNonLatinDigits(
        formatAdminDateTime("2026-11-30T12:00:00.000Z", "de-DE"),
      ),
    ).toBe(false);
  });
});
