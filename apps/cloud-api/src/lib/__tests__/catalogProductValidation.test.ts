import { describe, expect, it } from "vitest";

import {
  parseImageUrl,
  parseOptionalCurrency,
  parsePriceCents,
  parseRequiredName,
  parseStatus,
  rejectBodyOrgId,
} from "../catalogProductValidation.js";

describe("catalogProductValidation", () => {
  it("accepts integer minor units for EUR and TND", () => {
    expect(parsePriceCents(199)).toEqual({ ok: true, priceCents: 199 });
    expect(parsePriceCents(1250)).toEqual({ ok: true, priceCents: 1250 });
    expect(parsePriceCents(0)).toEqual({ ok: true, priceCents: 0 });
  });

  it("rejects non-integer and negative amounts", () => {
    expect(parsePriceCents(1.5).ok).toBe(false);
    expect(parsePriceCents(-1).ok).toBe(false);
    expect(parsePriceCents("100").ok).toBe(false);
    expect(parsePriceCents(Number.MAX_SAFE_INTEGER).ok).toBe(false);
  });

  it("forces product currency to match organization EUR or TND", () => {
    expect(parseOptionalCurrency(undefined, "EUR")).toEqual({
      ok: true,
      currency: "EUR",
    });
    expect(parseOptionalCurrency("tnd", "TND")).toEqual({
      ok: true,
      currency: "TND",
    });
    expect(parseOptionalCurrency("TND", "EUR").ok).toBe(false);
    expect(parseOptionalCurrency("EUR", "TND").ok).toBe(false);
    expect(parseOptionalCurrency("XXX", "EUR").ok).toBe(false);
  });

  it("rejects data URLs and requires http(s) image references", () => {
    expect(parseImageUrl(null)).toEqual({ ok: true, imageUrl: null });
    expect(parseImageUrl("https://cdn.example/p.png")).toEqual({
      ok: true,
      imageUrl: "https://cdn.example/p.png",
    });
    expect(parseImageUrl("data:image/png;base64,aaa").ok).toBe(false);
    expect(parseImageUrl("/local.png").ok).toBe(false);
  });

  it("requires a trimmed product name", () => {
    expect(parseRequiredName("  Coffee  ")).toEqual({ ok: true, name: "Coffee" });
    expect(parseRequiredName("").ok).toBe(false);
  });

  it("maps boolean active to status", () => {
    expect(parseStatus(true)).toEqual({ ok: true, status: "active" });
    expect(parseStatus(false)).toEqual({ ok: true, status: "inactive" });
    expect(parseStatus("inactive")).toEqual({ ok: true, status: "inactive" });
  });

  it("rejects client-supplied orgId keys", () => {
    expect(rejectBodyOrgId({ orgId: "x" })).toBe("orgId");
    expect(rejectBodyOrgId({ organization_id: "x" })).toBe("organization_id");
    expect(rejectBodyOrgId({ name: "Coffee" })).toBeNull();
  });
});
