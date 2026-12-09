import { beforeEach, describe, expect, it } from "vitest";

import { countryConfigService } from "../../countryConfig/CountryConfigService.js";
import { SEED_COUNTRY_CONFIG } from "../../countryConfig/__tests__/fixtures.js";
import {
  applyCountryFiscalRules,
  defaultCurrencyForCountry,
  deriveFiscalProfileKey,
  deriveReceiptMode,
  normalizeCountryCode,
} from "../businessProfileRules.js";
import {
  ISO_3166_COUNTRIES,
  isSupportedBusinessCurrency,
  suggestCurrencyForCountry,
} from "../../../../../packages/business-currency/src/index.ts";

describe("COUNTRY.PICKER.1 server rule", () => {
  beforeEach(() => {
    countryConfigService.resetForTests();
    countryConfigService.seedForTests(SEED_COUNTRY_CONFIG);
  });

  it("accepts every ISO country code (case-insensitive) and keeps the real code", () => {
    for (const code of ISO_3166_COUNTRIES) {
      expect(normalizeCountryCode(code)).toBe(code);
      expect(normalizeCountryCode(code.toLowerCase())).toBe(code);
    }
  });

  it("rejects invalid codes", () => {
    for (const bad of ["ZZ", "XX", "D", "DEU", "1A", "", "  ", null, undefined]) {
      expect(normalizeCountryCode(bad as string | null)).toBeNull();
    }
    expect(normalizeCountryCode("OTHER")).toBe("OTHER");
  });

  it("an unlisted country behaves exactly like generic OTHER (no fiscal, standard receipts)", () => {
    const unlisted = ISO_3166_COUNTRIES.find((c) => !countryConfigService.isKnownCode(c));
    expect(unlisted).toBeTruthy();
    for (const code of ["JP", "BR", "AE", "ZW"]) {
      expect(countryConfigService.isKnownCode(code)).toBe(false);
      const country = normalizeCountryCode(code)!;
      expect(applyCountryFiscalRules(country)).toEqual(applyCountryFiscalRules("OTHER"));
      expect(applyCountryFiscalRules(country)).toEqual({
        fiscalStatus: "not_required",
        fiscalProvider: "none",
        fiscalEnvironment: "not_configured",
      });
      expect(deriveReceiptMode(country)).toBe("standard");
      expect(deriveFiscalProfileKey(country, "none")).toBe("generic_standard");
    }
  });

  it("listed countries keep their current behaviour", () => {
    expect(applyCountryFiscalRules("DE").fiscalProvider).toBe("fiskaly");
    expect(deriveReceiptMode("DE")).toBe("certified_germany");
    expect(deriveFiscalProfileKey("DE", "fiskaly")).toBe("de_fiskaly_api");
    expect(deriveFiscalProfileKey("AT", "none")).toBe("at_coming_soon");
    expect(defaultCurrencyForCountry("TN")).toBe("TND");
    expect(defaultCurrencyForCountry("DE")).toBe("EUR");
  });

  it("country only suggests a currency; any ISO 4217 currency stays valid", () => {
    expect(defaultCurrencyForCountry("JP")).toBe("JPY");
    expect(suggestCurrencyForCountry("JP")).toBe("JPY");
    // A user choice different from the suggestion is not rejected by the country.
    expect(isSupportedBusinessCurrency("USD")).toBe(true);
    expect(isSupportedBusinessCurrency("EUR")).toBe(true);
  });
});
