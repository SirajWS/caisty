// CURRENCY.INTL.1 — Portal business form options: any ISO 4217 currency, the
// country only suggests; timezones come from the runtime IANA database.
import { describe, expect, it } from "vitest";

import {
  BUSINESS_CURRENCY_OPTIONS,
  businessCurrencyOptions,
  businessTimeZoneOptions,
} from "./businessCountries";

describe("businessCurrencyOptions", () => {
  it("lists every catalogue currency with the country's suggestion first", () => {
    const options = businessCurrencyOptions(["TND"], "USD");
    expect(options[0].code).toBe("TND");
    expect(options[1].code).toBe("USD");
    const codes = options.map((o) => o.code);
    for (const code of ["EUR", "USD", "MAD", "LYD", "JPY", "KWD", "CLF"]) {
      expect(codes).toContain(code);
    }
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.length).toBe(BUSINESS_CURRENCY_OPTIONS.length);
  });

  it("keeps a stored code outside the catalogue visible instead of replacing it", () => {
    const codes = businessCurrencyOptions([], "XYZ").map((o) => o.code);
    expect(codes[0]).toBe("XYZ");
  });

  it("labels codes with their English name", () => {
    const eur = businessCurrencyOptions([], null).find((o) => o.code === "EUR");
    expect(eur?.label).toMatch(/^EUR — /);
  });
});

describe("businessTimeZoneOptions", () => {
  it("contains common IANA zones and keeps the stored one", () => {
    const zones = businessTimeZoneOptions("Africa/Tunis");
    for (const tz of ["Europe/Berlin", "Africa/Tunis", "America/New_York", "Asia/Tokyo", "UTC"]) {
      expect(zones).toContain(tz);
    }
  });
});
