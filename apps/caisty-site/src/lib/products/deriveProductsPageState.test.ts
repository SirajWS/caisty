import { describe, expect, it } from "vitest";

import { deriveProductsPageState } from "./deriveProductsPageState";
import type { CatalogProduct } from "./portalProductApi";

const sample: CatalogProduct = {
  id: "p1",
  orgId: "org-a",
  name: "Coffee",
  description: "Hot drink",
  priceCents: 350,
  currency: "EUR",
  category: { id: "c1", name: "Drinks" },
  imageUrl: "https://cdn.example/coffee.png",
  status: "active",
  active: true,
  taxRateBps: 1900,
  baseUnit: null,
  saleUnitLabel: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("deriveProductsPageState", () => {
  it("shows loading separately from an empty catalog", () => {
    expect(
      deriveProductsPageState({
        loading: true,
        error: null,
        products: null,
        categories: [],
        search: "",
        categoryId: "",
        status: "all",
        locale: "en-GB",
      }).kind,
    ).toBe("loading");
  });

  it("treats a successful empty list as empty, not an error", () => {
    const state = deriveProductsPageState({
      loading: false,
      error: null,
      products: [],
      categories: [],
      search: "",
      categoryId: "",
      status: "all",
      locale: "en-GB",
    });
    expect(state.kind).toBe("empty");
    expect(state.catalogCount).toBe(0);
  });

  it("does not treat a failed request as an empty catalog", () => {
    const state = deriveProductsPageState({
      loading: false,
      error: "relation catalog_products does not exist",
      products: null,
      categories: [],
      search: "",
      categoryId: "",
      status: "all",
      locale: "en-GB",
    });
    expect(state.kind).toBe("error");
    expect(state.catalogCount).toBe(0);
    expect(state.rows).toEqual([]);
  });

  it("loads a product list with formatted EUR prices", () => {
    const state = deriveProductsPageState({
      loading: false,
      error: null,
      products: [sample],
      categories: [],
      search: "",
      categoryId: "",
      status: "all",
      locale: "en-GB",
    });
    expect(state.kind).toBe("ready");
    expect(state.rows[0]?.name).toBe("Coffee");
    expect(state.rows[0]?.priceLabel).toContain("3.50");
    expect(state.catalogCount).toBe(1);
  });

  it("filters by search, category, and status", () => {
    const tea: CatalogProduct = {
      ...sample,
      id: "p2",
      name: "Tea",
      status: "inactive",
      active: false,
      category: { id: "c2", name: "Hot" },
    };
    const base = {
      loading: false,
      error: null,
      products: [sample, tea],
      categories: [],
      locale: "en-GB",
    };
    expect(
      deriveProductsPageState({ ...base, search: "tea", categoryId: "", status: "all" }).rows.map(
        (row) => row.id,
      ),
    ).toEqual(["p2"]);
    expect(
      deriveProductsPageState({ ...base, search: "", categoryId: "c1", status: "all" }).rows.map(
        (row) => row.id,
      ),
    ).toEqual(["p1"]);
    expect(
      deriveProductsPageState({ ...base, search: "", categoryId: "", status: "inactive" }).rows.map(
        (row) => row.id,
      ),
    ).toEqual(["p2"]);
    expect(
      deriveProductsPageState({
        ...base,
        search: "missing",
        categoryId: "",
        status: "all",
      }).kind,
    ).toBe("no_matches");
  });
});
