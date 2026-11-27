import {
  clearPortalToken,
  getStoredPortalToken,
  PortalAuthError,
} from "../portalApi";

const RAW_API_BASE =
  import.meta.env.VITE_CLOUD_API_URL ||
  (import.meta.env.DEV ? "http://localhost:3333" : "https://api.caisty.com");
const API_BASE = RAW_API_BASE.replace(/\/+$/, "");

export class PortalProductApiError extends Error {
  readonly code?: string;
  readonly field?: string;
  readonly status?: number;

  constructor(message: string, opts?: { code?: string; field?: string; status?: number }) {
    super(message);
    this.name = "PortalProductApiError";
    this.code = opts?.code;
    this.field = opts?.field;
    this.status = opts?.status;
  }
}

export type CatalogProductStatus = "active" | "inactive";
export type CatalogAvailabilityMode = "all_devices" | "selected_devices";

export type CatalogAssignedDevice = {
  id: string;
  name: string;
  type: string;
  lifecycleStatus: string;
};

export type CatalogCategory = {
  id: string;
  orgId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type CatalogProduct = {
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  priceCents: number;
  currency: string;
  category: { id: string; name: string };
  imageUrl: string | null;
  status: CatalogProductStatus;
  active: boolean;
  taxRateBps: number | null;
  baseUnit: string | null;
  saleUnitLabel: string | null;
  availabilityMode?: CatalogAvailabilityMode;
  assignedDeviceIds?: string[];
  assignedDevices?: CatalogAssignedDevice[];
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
};

export type CatalogProductWriteBody = {
  name?: string;
  description?: string | null;
  priceCents?: number;
  categoryId?: string;
  imageUrl?: string | null;
  taxRateBps?: number | null;
  baseUnit?: string | null;
  saleUnitLabel?: string | null;
  status?: CatalogProductStatus;
  active?: boolean;
  availabilityMode?: CatalogAvailabilityMode;
  assignedDeviceIds?: string[];
  expectedUpdatedAt?: string;
};

export type CatalogUploadedImage = {
  imageId: string;
  contentType: string;
  byteSize: number;
  imageUrl: string;
};

type CatalogEnvelope = {
  ok?: boolean;
  message?: string;
  code?: string;
  field?: string;
  products?: CatalogProduct[];
  product?: CatalogProduct;
  categories?: CatalogCategory[];
  category?: CatalogCategory;
  image?: CatalogUploadedImage;
  deleted?: boolean;
};

export function parseCatalogListPayload(
  data: CatalogEnvelope | null | undefined,
  kind: "products" | "categories",
):
  | { ok: true; products: CatalogProduct[]; categories: CatalogCategory[] }
  | { ok: false; message: string; code?: string } {
  if (!data || data.ok !== true) {
    return {
      ok: false,
      message: data?.message ?? "Catalog request failed.",
      code: data?.code,
    };
  }
  if (kind === "products") {
    if (!Array.isArray(data.products)) {
      return { ok: false, message: "Catalog request failed." };
    }
    return { ok: true, products: data.products, categories: [] };
  }
  if (!Array.isArray(data.categories)) {
    return { ok: false, message: "Catalog request failed." };
  }
  return { ok: true, products: [], categories: data.categories };
}

function assertNoOrgOverride(body: Record<string, unknown>) {
  for (const key of Object.keys(body)) {
    const normalized = key.trim().toLowerCase().replace(/[\s_.-]+/g, "");
    if (normalized === "orgid" || normalized === "organizationid" || normalized === "tenantid") {
      throw new PortalProductApiError("orgId cannot be supplied by the client.", {
        code: "forbidden_field",
        field: key,
        status: 403,
      });
    }
  }
}

async function portalCatalogFetch(path: string, init: RequestInit = {}): Promise<CatalogEnvelope> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new PortalAuthError("Not signed in.");
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  let data: CatalogEnvelope = {};
  try {
    const text = await res.text();
    data = text ? (JSON.parse(text) as CatalogEnvelope) : {};
  } catch {
    data = { ok: false, message: `Request failed (${res.status}).` };
  }

  if (res.status === 401) {
    clearPortalToken();
    throw new PortalAuthError(data.message ?? "Session expired.");
  }

  if (!res.ok || data.ok === false) {
    throw new PortalProductApiError(data.message ?? `Request failed (${res.status}).`, {
      code: data.code,
      field: data.field,
      status: res.status,
    });
  }

  return data;
}

export async function fetchPortalCatalogProducts(): Promise<CatalogProduct[]> {
  const data = await portalCatalogFetch("/portal/products");
  const parsed = parseCatalogListPayload(data, "products");
  if (!parsed.ok) {
    throw new PortalProductApiError(parsed.message, { code: parsed.code });
  }
  return parsed.products;
}

export async function fetchPortalCatalogCategories(): Promise<CatalogCategory[]> {
  const data = await portalCatalogFetch("/portal/product-categories");
  const parsed = parseCatalogListPayload(data, "categories");
  if (!parsed.ok) {
    throw new PortalProductApiError(parsed.message, { code: parsed.code });
  }
  return parsed.categories;
}

export async function createPortalCatalogCategory(name: string): Promise<CatalogCategory> {
  const body = { name };
  assertNoOrgOverride(body);
  const data = await portalCatalogFetch("/portal/product-categories", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!data.category) throw new PortalProductApiError("Create category failed.");
  return data.category;
}

export async function updatePortalCatalogCategory(
  id: string,
  name: string,
): Promise<CatalogCategory> {
  const body = { name };
  assertNoOrgOverride(body);
  const data = await portalCatalogFetch(`/portal/product-categories/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  if (!data.category) throw new PortalProductApiError("Update category failed.");
  return data.category;
}

export async function createPortalCatalogProduct(
  body: CatalogProductWriteBody,
): Promise<CatalogProduct> {
  assertNoOrgOverride(body as unknown as Record<string, unknown>);
  const data = await portalCatalogFetch("/portal/products", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!data.product) throw new PortalProductApiError("Create product failed.");
  return data.product;
}

export async function updatePortalCatalogProduct(
  id: string,
  body: CatalogProductWriteBody,
): Promise<CatalogProduct> {
  assertNoOrgOverride(body as unknown as Record<string, unknown>);
  const data = await portalCatalogFetch(`/portal/products/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  if (!data.product) throw new PortalProductApiError("Update product failed.");
  return data.product;
}

export async function uploadPortalCatalogImage(dataUrl: string): Promise<CatalogUploadedImage> {
  const body = { dataUrl };
  assertNoOrgOverride(body);
  const data = await portalCatalogFetch("/portal/catalog/images", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (!data.image?.imageUrl) throw new PortalProductApiError("Image upload failed.");
  return data.image;
}

export async function activatePortalCatalogProduct(id: string): Promise<CatalogProduct> {
  const data = await portalCatalogFetch(
    `/portal/products/${encodeURIComponent(id)}/activate`,
    { method: "POST" },
  );
  if (!data.product) throw new PortalProductApiError("Activate failed.");
  return data.product;
}

export async function deletePortalCatalogProduct(
  id: string,
): Promise<{ id: string; deleted: true; deletedAt: string }> {
  const data = await portalCatalogFetch(`/portal/products/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!data.ok || data.deleted !== true || !data.product?.id) {
    throw new PortalProductApiError("Delete failed.");
  }
  return {
    id: data.product.id,
    deleted: true,
    deletedAt: String(data.product.deletedAt ?? ""),
  };
}

export async function deactivatePortalCatalogProduct(id: string): Promise<CatalogProduct> {
  const data = await portalCatalogFetch(
    `/portal/products/${encodeURIComponent(id)}/deactivate`,
    { method: "POST" },
  );
  if (!data.product) throw new PortalProductApiError("Deactivate failed.");
  return data.product;
}
