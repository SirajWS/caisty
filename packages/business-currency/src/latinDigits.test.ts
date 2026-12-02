import { describe, expect, it } from "vitest";
import { formatMinorUnits } from "./format";
import {
  containsNonLatinDigits,
  ensureLatinNumberingLocale,
  formatDateTimeLatin,
  formatNumberLatin,
  normalizeDigitsToLatin,
} from "./latinDigits";

describe("I18N.1 latin digits", () => {
  it("appends -u-nu-latn to locale tags", () => {
    expect(ensureLatinNumberingLocale("ar-SA")).toBe("ar-SA-u-nu-latn");
    expect(ensureLatinNumberingLocale("en-GB")).toBe("en-GB-u-nu-latn");
    expect(ensureLatinNumberingLocale("ar-SA-u-nu-arab")).toBe("ar-SA-u-nu-latn");
  });

  it("formats Arabic locale money with Latin digits and TND precision", () => {
    const out = formatMinorUnits(21000, "TND", "ar-SA");
    expect(out).toMatch(/21[,.]000/);
    expect(containsNonLatinDigits(out)).toBe(false);
  });

  it("formats EUR/LYD/negative/zero with Latin digits in Arabic", () => {
    expect(containsNonLatinDigits(formatMinorUnits(5000, "EUR", "ar"))).toBe(false);
    expect(formatMinorUnits(5000, "EUR", "ar")).toMatch(/50[,.]00/);
    expect(containsNonLatinDigits(formatMinorUnits(13125, "LYD", "ar-TN"))).toBe(
      false,
    );
    expect(containsNonLatinDigits(formatMinorUnits(-7000, "TND", "ar-SA"))).toBe(
      false,
    );
    expect(containsNonLatinDigits(formatMinorUnits(0, "TND", "ar-SA"))).toBe(false);
  });

  it("formats numbers and datetimes with Latin digits for all portal languages", () => {
    for (const locale of ["en-GB", "de-DE", "fr-FR", "ar-SA"]) {
      const n = formatNumberLatin(12345.678, locale, {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      });
      expect(containsNonLatinDigits(n)).toBe(false);
      const d = formatDateTimeLatin(new Date("2026-11-30T12:00:00.000Z"), locale, {
        timeZone: "Europe/Berlin",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
      expect(containsNonLatinDigits(d)).toBe(false);
    }
  });

  it("normalizes Arabic-Indic and Eastern digits for parsing", () => {
    expect(normalizeDigitsToLatin("٢١.٠٠٠")).toBe("21.000");
    expect(normalizeDigitsToLatin("۲۱.۰۰۰")).toBe("21.000");
    expect(normalizeDigitsToLatin("-٧.٠٠٠")).toBe("-7.000");
    expect(normalizeDigitsToLatin("")).toBe("");
  });
});
