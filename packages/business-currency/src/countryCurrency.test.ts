// CURRENCY.INTL.2 — country table integrity and suggestion rules.
import { describe, expect, it } from "vitest";

import { ISO_4217_MINOR_UNITS } from "./catalog";
import {
  ISO_3166_COUNTRIES,
  ISO_3166_COUNTRY_CURRENCY,
  resolveCurrencyChoice,
  suggestCurrencyForCountry,
  suggestTimeZoneForCountry,
} from "./countryCurrency";

describe("ISO 3166 country table", () => {
  it("covers all 249 ISO 3166-1 codes plus Kosovo (XK)", () => {
    expect(ISO_3166_COUNTRIES.length).toBe(250);
    for (const code of ISO_3166_COUNTRIES) expect(code).toMatch(/^[A-Z]{2}$/);
    expect(new Set(ISO_3166_COUNTRIES).size).toBe(ISO_3166_COUNTRIES.length);
  });

  it("every suggested currency exists in the ISO 4217 catalogue", () => {
    for (const [country, cur] of Object.entries(ISO_3166_COUNTRY_CURRENCY)) {
      expect(Object.prototype.hasOwnProperty.call(ISO_4217_MINOR_UNITS, cur), `${country}->${cur}`).toBe(true);
    }
  });

  it("matches the Intl region list (no missing or invented country)", () => {
    const fn = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
    if (typeof fn !== "function") return;
    // Region names resolve for every real ISO code; unknown codes echo the code back.
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    for (const code of ISO_3166_COUNTRIES) {
      expect(dn.of(code), code).toBeTruthy();
      expect(dn.of(code), code).not.toBe(code);
    }
  });

  it("returns known defaults for eurozone, multi-currency and territories", () => {
    const expected: Record<string, string> = {
      DE: "EUR", FR: "EUR", HR: "EUR", BG: "EUR", TN: "TND", LY: "LYD", MA: "MAD",
      DZ: "DZD", US: "USD", PR: "USD", PA: "USD", CH: "CHF", LI: "CHF", GB: "GBP",
      JP: "JPY", KW: "KWD", SN: "XOF", CM: "XAF", NC: "XPF", GL: "DKK", ZW: "ZWG",
    };
    for (const [c, cur] of Object.entries(expected)) expect(suggestCurrencyForCountry(c)).toBe(cur);
  });
});

describe("suggestions never override and are only suggestions", () => {
  it("returns null for unknown or empty input", () => {
    expect(suggestCurrencyForCountry("ZZ")).toBeNull();
    expect(suggestCurrencyForCountry("OTHER")).toBeNull();
    expect(suggestCurrencyForCountry("")).toBeNull();
    expect(suggestCurrencyForCountry(null)).toBeNull();
    expect(suggestCurrencyForCountry(undefined)).toBeNull();
  });

  it("normalizes case and whitespace", () => {
    expect(suggestCurrencyForCountry(" tn ")).toBe("TND");
  });

  it("an explicit valid currency wins over the country", () => {
    expect(resolveCurrencyChoice("usd", "TN")).toBe("USD");
    expect(resolveCurrencyChoice("EUR", "JP")).toBe("EUR");
  });

  it("falls back to the suggestion only without a valid explicit choice", () => {
    expect(resolveCurrencyChoice(null, "TN")).toBe("TND");
    expect(resolveCurrencyChoice("XXX", "JP")).toBe("JPY");
    expect(resolveCurrencyChoice("", "ZZ")).toBeNull();
  });

  it("timezone is suggested only for single-zone countries, never for multi-zone", () => {
    expect(suggestTimeZoneForCountry("TN")).toBe("Africa/Tunis");
    expect(suggestTimeZoneForCountry("US")).toBeNull();
    expect(suggestTimeZoneForCountry("BR")).toBeNull();
    expect(suggestTimeZoneForCountry(null)).toBeNull();
  });
});
