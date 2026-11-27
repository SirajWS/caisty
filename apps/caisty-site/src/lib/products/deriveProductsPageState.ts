import { formatMinorUnits } from "../money/formatMinorUnits";
import type { CatalogCategory, CatalogProduct } from "./portalProductApi";

export type ProductStatusFilter = "all" | "active" | "inactive";

export type ProductsPageKind =
  | "loading"
  | "error"
  | "empty"
  | "no_matches"
  | "ready";

export type ProductTableRow = {
  id: string;
  name: string;
  description: string | null;
  categoryId: string;
  categoryName: string;
  priceCents: number;
  currency: string;
  priceLabel: string;
  status: "active" | "inactive";
  imageUrl: string | null;
};

export type DeriveProductsPageInput = {
  loading: boolean;
  error: string | null;
  products: CatalogProduct[] | null;
  categories: CatalogCategory[];
  search: string;
  categoryId: string;
  status: ProductStatusFilter;
  locale: string;
};

export type DeriveProductsPageState = {
  kind: ProductsPageKind;
  rows: ProductTableRow[];
  visibleCount: number;
  catalogCount: number;
  error: string | null;
};

function matchesSearch(product: CatalogProduct, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return product.name.toLowerCase().includes(q);
}

function matchesCategory(product: CatalogProduct, categoryId: string): boolean {
  if (!categoryId) return true;
  return product.category.id === categoryId;
}

function matchesStatus(product: CatalogProduct, status: ProductStatusFilter): boolean {
  if (status === "all") return true;
  return product.status === status;
}

export function deriveProductsPageState(
  input: DeriveProductsPageInput,
): DeriveProductsPageState {
  if (input.loading) {
    return {
      kind: "loading",
      rows: [],
      visibleCount: 0,
      catalogCount: 0,
      error: null,
    };
  }

  if (input.error || input.products == null) {
    return {
      kind: "error",
      rows: [],
      visibleCount: 0,
      catalogCount: 0,
      error: input.error ?? "Catalog request failed.",
    };
  }

  const catalogCount = input.products.length;
  if (catalogCount === 0) {
    return {
      kind: "empty",
      rows: [],
      visibleCount: 0,
      catalogCount: 0,
      error: null,
    };
  }

  const rows = input.products
    .filter(
      (product) =>
        matchesSearch(product, input.search) &&
        matchesCategory(product, input.categoryId) &&
        matchesStatus(product, input.status),
    )
    .map((product) => ({
      id: product.id,
      name: product.name,
      description: product.description,
      categoryId: product.category.id,
      categoryName: product.category.name,
      priceCents: product.priceCents,
      currency: product.currency,
      priceLabel: formatMinorUnits(product.priceCents, product.currency, input.locale),
      status: product.status,
      imageUrl: product.imageUrl,
    }));

  if (rows.length === 0) {
    return {
      kind: "no_matches",
      rows: [],
      visibleCount: 0,
      catalogCount,
      error: null,
    };
  }

  return {
    kind: "ready",
    rows,
    visibleCount: rows.length,
    catalogCount,
    error: null,
  };
}
