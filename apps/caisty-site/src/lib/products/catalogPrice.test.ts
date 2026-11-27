import { describe, expect, it } from "vitest";

import { validateProductForm } from "../../components/products/ProductFormDialog";
import {
  formatPriceInputFromMinor,
  formatTaxRateBpsInput,
  isHttpImageUrl,
  parseCatalogPriceInput,
  parseTaxPercentToBps,
  resolveSubmitPriceCents,
} from "./catalogPrice";

const formLabels = {
  errorName: "name",
  errorPrice: "price",
  errorCategory: "category",
  errorImage: "image",
  errorTax: "tax",
};

describe("catalog price conversion", () => {
  it("converts EUR 3.50 to 350 minor units", () => {
    expect(parseCatalogPriceInput("3.50", "EUR")).toEqual({ ok: true, priceCents: 350 });
    expect(formatPriceInputFromMinor(350, "EUR")).toBe("3.50");
  });

  it("converts TND 3.500 to 3500 minor units", () => {
    expect(parseCatalogPriceInput("3.500", "TND")).toEqual({ ok: true, priceCents: 3500 });
    expect(formatPriceInputFromMinor(3500, "TND")).toBe("3.500");
  });

  it("preserves original minor units when the price field is unchanged", () => {
    expect(
      resolveSubmitPriceCents({
        raw: "3.50",
        originalRaw: "3.50",
        originalPriceCents: 351,
        currency: "EUR",
      }),
    ).toEqual({ ok: true, priceCents: 351 });
  });

  it("rejects invalid, negative, overflowing, and overly precise prices", () => {
    expect(parseCatalogPriceInput("", "EUR").ok).toBe(false);
    expect(parseCatalogPriceInput("-1", "EUR").ok).toBe(false);
    expect(parseCatalogPriceInput("3.501", "EUR").ok).toBe(false);
    expect(parseCatalogPriceInput("3.5001", "TND").ok).toBe(false);
    expect(parseCatalogPriceInput("abc", "TND").ok).toBe(false);
    expect(parseCatalogPriceInput("999999999999", "EUR").ok).toBe(false);
  });

  it("converts tax percent to taxRateBps", () => {
    expect(parseTaxPercentToBps("19")).toEqual({ ok: true, taxRateBps: 1900 });
    expect(parseTaxPercentToBps("7.5")).toEqual({ ok: true, taxRateBps: 750 });
    expect(formatTaxRateBpsInput(1900)).toBe("19");
    expect(parseTaxPercentToBps("").ok).toBe(true);
    expect(parseTaxPercentToBps("-1").ok).toBe(false);
    expect(parseTaxPercentToBps("19.123").ok).toBe(false);
  });

  it("rejects data URLs and local paths for images", () => {
    expect(isHttpImageUrl("https://cdn.example/p.png")).toBe(true);
    expect(isHttpImageUrl("http://cdn.example/p.png")).toBe(true);
    expect(isHttpImageUrl("")).toBe(true);
    expect(isHttpImageUrl("data:image/png;base64,aaa")).toBe(false);
    expect(isHttpImageUrl("/local.png")).toBe(false);
  });

  it("validates create form fields", () => {
    expect(
      validateProductForm(
        {
          name: "Coffee",
          description: "",
          price: "3.50",
          categoryId: "cat-1",
          imageUrl: "https://cdn.example/p.png",
          taxPercent: "19",
          baseUnit: "",
          saleUnitLabel: "",
          active: true,
          availabilityMode: "all_devices",
          assignedDeviceIds: [],
        },
        {
          originalPriceRaw: null,
          originalPriceCents: null,
          currency: "EUR",
          labels: formLabels,
        },
      ),
    ).toBeNull();
    expect(
      validateProductForm(
        {
          name: "",
          description: "",
          price: "3.50",
          categoryId: "cat-1",
          imageUrl: "",
          taxPercent: "",
          baseUnit: "",
          saleUnitLabel: "",
          active: true,
          availabilityMode: "all_devices",
          assignedDeviceIds: [],
        },
        {
          originalPriceRaw: null,
          originalPriceCents: null,
          currency: "EUR",
          labels: formLabels,
        },
      ),
    ).toBe("name");
  });
});
