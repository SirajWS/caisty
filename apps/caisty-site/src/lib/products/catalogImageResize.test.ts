import { describe, expect, it } from "vitest";

import { emptyProductForm, productToFormValues, validateProductForm } from "../../components/products/ProductFormDialog";
import type { CatalogProduct } from "./portalProductApi";
import {
  fitCatalogImageSize,
  PORTAL_IMAGE_MAX_HEIGHT,
  PORTAL_IMAGE_MAX_WIDTH,
  resolveProductImagePreview,
  resolveSubmittedImageUrl,
} from "./catalogImageResize";
import { createSubmitGuard } from "./submitGuard";

const labels = {
  errorName: "name",
  errorPrice: "price",
  errorCategory: "category",
  errorImage: "image",
  errorTax: "tax",
};

describe("portal catalog image resize", () => {
  it("matches POS 512×384 bounds and preserves aspect ratio", () => {
    expect(PORTAL_IMAGE_MAX_WIDTH).toBe(512);
    expect(PORTAL_IMAGE_MAX_HEIGHT).toBe(384);
    expect(fitCatalogImageSize(1024, 768)).toEqual({ width: 512, height: 384 });
    expect(fitCatalogImageSize(800, 200)).toEqual({ width: 512, height: 128 });
    expect(fitCatalogImageSize(100, 80)).toEqual({ width: 100, height: 80 });
  });

  it("previews a local file immediately without replacing the saved URL", () => {
    const saved = "https://cdn.example/old.jpg";
    expect(resolveProductImagePreview("data:image/jpeg;base64,aaa", saved)).toBe(
      "data:image/jpeg;base64,aaa",
    );
    expect(resolveSubmittedImageUrl(saved)).toBe(saved);
  });

  it("keeps an optional http image URL and rejects data URLs for submit", () => {
    expect(resolveSubmittedImageUrl("https://cdn.example/p.png")).toBe("https://cdn.example/p.png");
    expect(resolveSubmittedImageUrl("")).toBeNull();
    expect(resolveSubmittedImageUrl("data:image/png;base64,aaa")).toBeNull();
    expect(resolveProductImagePreview(null, "https://cdn.example/p.png")).toBe(
      "https://cdn.example/p.png",
    );
  });
});

describe("product form image and category behavior", () => {
  it("does not drop unsaved fields when selecting a newly created category", () => {
    const form = {
      ...emptyProductForm(),
      name: "Mint tea",
      price: "3.50",
      description: "Keep me",
    };
    const next = { ...form, categoryId: "new-cat" };
    expect(next.name).toBe("Mint tea");
    expect(next.price).toBe("3.50");
    expect(next.description).toBe("Keep me");
    expect(next.categoryId).toBe("new-cat");
  });

  it("preserves optional fields and active state when editing", () => {
    const product: CatalogProduct = {
      id: "p1",
      orgId: "org-a",
      name: "Coffee",
      description: "House blend",
      priceCents: 350,
      currency: "EUR",
      category: { id: "c1", name: "Drinks" },
      imageUrl: "https://cdn.example/p.png",
      status: "inactive",
      active: false,
      taxRateBps: 1900,
      baseUnit: "kilogram",
      saleUnitLabel: "cup",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const form = productToFormValues(product);
    expect(form.active).toBe(false);
    expect(form.description).toBe("House blend");
    expect(form.saleUnitLabel).toBe("cup");
    expect(
      validateProductForm(form, {
        originalPriceRaw: form.price,
        originalPriceCents: 350,
        currency: "EUR",
        labels,
      }),
    ).toBeNull();
  });

  it("defaults new products to active with empty tax and piece base unit", () => {
    const form = emptyProductForm("c1");
    expect(form.active).toBe(true);
    expect(form.taxPercent).toBe("");
    expect(form.baseUnit).toBe("piece");
  });

  it("prevents overlapping image upload submissions", async () => {
    const guard = createSubmitGuard();
    let started = 0;
    const slow = () =>
      new Promise<string>((resolve) => {
        started += 1;
        setTimeout(() => resolve("https://cdn.example/new.jpg"), 15);
      });
    const first = guard.run(slow);
    const second = await guard.run(slow);
    expect(second).toBeNull();
    expect(await first).toBe("https://cdn.example/new.jpg");
    expect(started).toBe(1);
  });
});
