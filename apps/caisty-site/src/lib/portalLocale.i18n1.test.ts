import { describe, expect, it } from "vitest";
import { containsNonLatinDigits, formatMinorUnits } from "@caisty/business-currency";
import { portalLocaleTag } from "./portalLocale";
import {
  formatPortalDateTime,
  formatPortalNumber,
} from "./formatLatin";

describe("I18N.1 portal Latin digits", () => {
  it("portalLocaleTag always requests Latin numbering", () => {
    expect(portalLocaleTag("en")).toContain("nu-latn");
    expect(portalLocaleTag("de")).toContain("nu-latn");
    expect(portalLocaleTag("fr")).toContain("nu-latn");
    expect(portalLocaleTag("ar")).toBe("ar-SA-u-nu-latn");
  });

  it("formats refund-style TND amounts in Arabic with Latin digits", () => {
    const locale = portalLocaleTag("ar");
    for (const minor of [21000, 17647, 3353, 0, -7000]) {
      const out = formatMinorUnits(minor, "TND", locale);
      expect(containsNonLatinDigits(out)).toBe(false);
    }
    expect(formatMinorUnits(5000, "EUR", locale)).toMatch(/50[,.]00/);
  });

  it("formats numbers and dates for EN/DE/FR/AR without non-Latin digits", () => {
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const locale = portalLocaleTag(lang);
      const n = formatPortalNumber(50600 / 1000, locale, {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      });
      expect(containsNonLatinDigits(n)).toBe(false);
      const d = formatPortalDateTime("2026-11-30T12:00:00.000Z", locale);
      expect(containsNonLatinDigits(d)).toBe(false);
    }
  });
});
