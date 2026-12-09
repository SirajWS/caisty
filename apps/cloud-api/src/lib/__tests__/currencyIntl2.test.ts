// CURRENCY.INTL.2 — server-side validation consistency: unsupported codes are
// rejected, the lock rule is unchanged, the country only suggests a currency.
import { describe, expect, it } from "vitest";

import {
  ISO_3166_COUNTRY_CURRENCY,
  isSupportedBusinessCurrency,
  normalizeCurrencyCode,
  suggestCurrencyForCountry,
} from "../../../../../packages/business-currency/src/index.ts";
import { businessCurrencyNeedsReview, businessLockViolation } from "../currencyLock.js";

const norm = (v: string | null | undefined) => (v ? v.trim().toUpperCase() : null);
const locked = { country: "TN", currency: "TND", currencyLockedAt: new Date("2026-12-01") };
const open = { country: "TN", currency: "TND", currencyLockedAt: null };

describe("currency validation", () => {
  it("rejects unsupported, empty and malformed codes", () => {
    for (const bad of ["", "XYZ", "XXX", "XAU", "tn", "EURO", "12", null, undefined]) {
      expect(isSupportedBusinessCurrency(normalizeCurrencyCode(bad as string))).toBe(false);
    }
    expect(businessCurrencyNeedsReview("XYZ")).toBe(true);
    expect(businessCurrencyNeedsReview("JPY")).toBe(false);
  });

  it("every country suggestion is a currency the server accepts", () => {
    for (const cur of Object.values(ISO_3166_COUNTRY_CURRENCY)) {
      expect(isSupportedBusinessCurrency(cur)).toBe(true);
    }
    expect(suggestCurrencyForCountry("JP")).toBe("JPY");
  });
});

describe("lock after first device activation", () => {
  it("is not enforced before activation", () => {
    expect(businessLockViolation(open, { country: "DE", currency: "EUR" }, norm)).toBeNull();
  });

  it("rejects a currency change once locked, whatever the country suggests", () => {
    expect(businessLockViolation(locked, { currency: "EUR" }, norm)?.error).toBe("currency_locked");
    expect(businessLockViolation(locked, { currency: "jpy" }, norm)?.error).toBe("currency_locked");
  });

  it("rejects a country change once locked", () => {
    expect(businessLockViolation(locked, { country: "DE" }, norm)?.error).toBe("country_locked");
    expect(businessLockViolation(locked, { country: null }, norm)?.error).toBe("country_locked");
  });

  it("allows re-sending the unchanged values", () => {
    expect(businessLockViolation(locked, { country: "tn", currency: "tnd" }, norm)).toBeNull();
    expect(businessLockViolation(locked, {}, norm)).toBeNull();
  });
});
