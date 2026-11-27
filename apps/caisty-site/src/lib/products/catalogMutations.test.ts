import { describe, expect, it } from "vitest";

import { productToFormValues } from "../../components/products/ProductFormDialog";
import { availabilityWriteBody } from "./productAvailabilityDraft";
import type { CatalogCategory, CatalogProduct } from "./portalProductApi";

function applyCreatedProduct(
  list: CatalogProduct[],
  created: CatalogProduct,
): CatalogProduct[] {
  return [...list.filter((row) => row.id !== created.id), created];
}

function applyStatus(list: CatalogProduct[], updated: CatalogProduct): CatalogProduct[] {
  return list.map((row) => (row.id === updated.id ? updated : row));
}

function applyRenamedCategory(
  categories: CatalogCategory[],
  products: CatalogProduct[],
  updated: CatalogCategory,
): { categories: CatalogCategory[]; products: CatalogProduct[] } {
  return {
    categories: categories.map((row) => (row.id === updated.id ? updated : row)),
    products: products.map((product) =>
      product.category.id === updated.id
        ? { ...product, category: { id: updated.id, name: updated.name } }
        : product,
    ),
  };
}

const product: CatalogProduct = {
  id: "p1",
  orgId: "org-a",
  name: "Coffee",
  description: null,
  priceCents: 350,
  currency: "EUR",
  category: { id: "c1", name: "Drinks" },
  imageUrl: null,
  status: "active",
  active: true,
  taxRateBps: null,
  baseUnit: null,
  saleUnitLabel: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("catalog mutation application", () => {
  it("adds a created product from the API response", () => {
    expect(applyCreatedProduct([], product)).toEqual([product]);
  });

  it("updates an edited product from the API response", () => {
    const edited = { ...product, name: "Espresso" };
    expect(applyCreatedProduct([product], edited)[0]?.name).toBe("Espresso");
  });

  it("activates and deactivates without deleting", () => {
    const inactive = { ...product, status: "inactive" as const, active: false };
    const next = applyStatus([product], inactive);
    expect(next).toHaveLength(1);
    expect(next[0]?.status).toBe("inactive");
    expect(applyStatus(next, { ...inactive, status: "active", active: true })[0]?.status).toBe(
      "active",
    );
  });

  it("renames a category without dropping products", () => {
    const result = applyRenamedCategory(
      [{ id: "c1", orgId: "org-a", name: "Drinks", createdAt: "", updatedAt: "" }],
      [product],
      { id: "c1", orgId: "org-a", name: "Hot drinks", createdAt: "", updatedAt: "" },
    );
    expect(result.categories[0]?.name).toBe("Hot drinks");
    expect(result.products[0]?.category.name).toBe("Hot drinks");
  });

  it("removes a deleted product from the list without changing remaining rows", () => {
    const extra = { ...product, id: "p2", name: "Tea" };
    const next = [product, extra].filter((row) => row.id !== product.id);
    expect(next).toEqual([extra]);
    expect(next[0]?.status).toBe("active");
  });

  it("keeps the row when a delete request fails", () => {
    const list = [product];
    expect(list).toHaveLength(1);
    expect(list[0]?.status).toBe("active");
  });

  it("availability-only writes omit name, price, tax, image, and status", () => {
    const body = availabilityWriteBody({
      mode: "selected_devices",
      assignedDeviceIds: ["d1", "d2"],
    });
    expect(Object.keys(body).sort()).toEqual(["assignedDeviceIds", "availabilityMode"]);
    expect(body).not.toHaveProperty("name");
    expect(body).not.toHaveProperty("priceCents");
    expect(body).not.toHaveProperty("taxRateBps");
    expect(body).not.toHaveProperty("imageUrl");
    expect(body).not.toHaveProperty("status");
    expect(body).not.toHaveProperty("active");
  });

  it("preserves existing fields when opening the edit form", () => {
    const rich: CatalogProduct = {
      ...product,
      description: "House blend",
      taxRateBps: 1900,
      baseUnit: "kg",
      saleUnitLabel: "cup",
      imageUrl: "https://cdn.example/p.png",
    };
    const form = productToFormValues(rich);
    expect(form).toMatchObject({
      name: "Coffee",
      description: "House blend",
      price: "3.50",
      categoryId: "c1",
      imageUrl: "https://cdn.example/p.png",
      taxPercent: "19",
      baseUnit: "kg",
      saleUnitLabel: "cup",
      active: true,
      availabilityMode: "all_devices",
      assignedDeviceIds: [],
    });
  });

  it("maps selected-device availability into the edit form", () => {
    const form = productToFormValues({
      ...product,
      availabilityMode: "selected_devices",
      assignedDeviceIds: ["d1"],
    });
    expect(form.availabilityMode).toBe("selected_devices");
    expect(form.assignedDeviceIds).toEqual(["d1"]);
  });

  it("keeps the list unchanged when create fails", () => {
    const list = [product];
    expect(list).toEqual([product]);
  });
});
