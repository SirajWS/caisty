import { formatMinorUnits } from "../money/formatMinorUnits";
import type { CatalogCategory, CatalogProduct } from "./portalProductApi";

export type ProductStatusFilter = "all" | "active" | "inactive";
export type ProductDeviceFilter = string;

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
  availabilityLabel: string;
};

export type DeriveProductsPageInput = {
  loading: boolean;
  error: string | null;
  products: CatalogProduct[] | null;
  categories: CatalogCategory[];
  search: string;
  categoryId: string;
  status: ProductStatusFilter;
  deviceFilter?: ProductDeviceFilter;
  locale: string;
  availabilityLabels: {
    all: string;
    none: string;
    selectedCount: string;
  };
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

function matchesDevice(product: CatalogProduct, deviceFilter: string): boolean {
  if (!deviceFilter) return true;
  const mode =
    product.availabilityMode === "selected_devices" ? "selected_devices" : "all_devices";
  if (deviceFilter === "all_devices") return mode === "all_devices";
  if (mode === "all_devices") return true;
  return (product.assignedDeviceIds ?? []).includes(deviceFilter);
}

export function formatProductAvailabilityLabel(
  product: CatalogProduct,
  labels: { all: string; none: string; selectedCount: string },
): string {
  const mode =
    product.availabilityMode === "selected_devices" ? "selected_devices" : "all_devices";
  if (mode !== "selected_devices") return labels.all;
  const names = (product.assignedDevices ?? [])
    .map((device) => device.name?.trim())
    .filter((name): name is string => Boolean(name));
  const count = Math.max(names.length, product.assignedDeviceIds?.length ?? 0);
  if (count === 0) return labels.none;
  if (names.length > 0 && names.length <= 2) return names.join(", ");
  return labels.selectedCount.replace("{{count}}", String(count));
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
        matchesStatus(product, input.status) &&
        matchesDevice(product, input.deviceFilter ?? ""),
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
      availabilityLabel: formatProductAvailabilityLabel(product, input.availabilityLabels),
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
