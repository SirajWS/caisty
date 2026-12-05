import { describe, expect, it } from "vitest";

import { businessLockViolation } from "../currencyLock.js";

const normalize = (v: string | null | undefined) => {
  const up = String(v ?? "").trim().toUpperCase();
  return ["TN", "DE", "FR", "AT"].includes(up) ? up : null;
};

const locked = { country: "TN", currency: "TND", currencyLockedAt: new Date("2026-11-19T14:31:07Z") };
const unlocked = { ...locked, currencyLockedAt: null };

describe("BUSINESS.PROFILE.FIX.1 businessLockViolation", () => {
  it("allows any change before the first POS activation", () => {
    expect(businessLockViolation(unlocked, { country: "DE", currency: "EUR" }, normalize)).toBeNull();
  });

  it("rejects a country change after activation with country_locked", () => {
    expect(businessLockViolation(locked, { country: "DE", currency: "TND" }, normalize)?.error).toBe(
      "country_locked",
    );
  });

  it("rejects clearing the country after activation", () => {
    expect(businessLockViolation(locked, { country: "" }, normalize)?.error).toBe("country_locked");
    expect(businessLockViolation(locked, { country: null }, normalize)?.error).toBe("country_locked");
  });

  it("rejects a currency change after activation with currency_locked", () => {
    expect(businessLockViolation(locked, { country: "TN", currency: "EUR" }, normalize)?.error).toBe(
      "currency_locked",
    );
  });

  it("does not depend on the country catalogue being loaded", () => {
    const none = () => null;
    expect(businessLockViolation(locked, { country: "" }, none)?.error).toBe("country_locked");
    expect(businessLockViolation(locked, { country: "DE" }, none)?.error).toBe("country_locked");
    expect(businessLockViolation(locked, { country: "tn" }, none)).toBeNull();
  });

  it("accepts the unchanged country and currency (case-insensitive) and omitted fields", () => {
    expect(businessLockViolation(locked, { country: "tn", currency: "tnd" }, normalize)).toBeNull();
    expect(businessLockViolation(locked, {}, normalize)).toBeNull();
  });
});
