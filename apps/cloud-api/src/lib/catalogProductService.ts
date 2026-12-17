import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { sameMillisecond } from "./timestampMillis.js";
import { businessProfiles } from "../db/schema/businessProfiles.js";
import {
  catalogCategories,
  catalogProducts,
} from "../db/schema/catalogProducts.js";
import {
  AVAILABILITY_ALL_DEVICES,
  AVAILABILITY_SELECTED_DEVICES,
  assertAssignableOrgDevices,
  isProductAssignedToDevice,
  loadAssignedDevicesForOrg,
  loadAssignmentsByProduct,
  normalizeAvailabilityMode,
  parseAvailabilityInput,
  replaceProductDeviceAssignments,
  type CatalogAssignedDevice,
  type CatalogAvailabilityMode,
} from "./catalogAvailability.js";
import { getCurrencyPrecision } from "../../../../packages/business-currency/src/index.ts";
import {
  isCatalogUuid,
  parseImageUrl,
  parseOptionalCurrency,
  parseOptionalDescription,
  parseOptionalTaxRateBps,
  parseOptionalUnitLabel,
  parsePriceCents,
  parseRequiredName,
  parseStatus,
  type CatalogProductStatus,
} from "./catalogProductValidation.js";

export type CatalogActor = {
  customerId: string;
  orgId: string;
};

export type CatalogFailure = {
  ok: false;
  code: string;
  message: string;
  field?: string;
};

export type CatalogSuccess<T> = { ok: true; data: T };
export type CatalogResult<T> = CatalogSuccess<T> | CatalogFailure;

export type CatalogCategoryResponse = {
  id: string;
  orgId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type CatalogProductResponse = {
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
  availabilityMode: CatalogAvailabilityMode;
  assignedDeviceIds: string[];
  assignedDevices: CatalogAssignedDevice[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

/** POS-facing product: stable UUID, no client-controlled org field. */
export type PosCatalogProduct = {
  id: string;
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
  availabilityMode: CatalogAvailabilityMode;
  assignedToDevice: boolean;
  availableOnDevice: boolean;
  deleted: boolean;
  deletedAt: string | null;
  updatedAt: string;
};

export type PosCatalogPayload = {
  orgId: string;
  currency: string;
  currencyPrecision: number;
  complete: true;
  products: PosCatalogProduct[];
};

function failure(code: string, message: string, field?: string): CatalogFailure {
  return { ok: false, code, message, ...(field ? { field } : {}) };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "23505"
  );
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapCategory(row: typeof catalogCategories.$inferSelect): CatalogCategoryResponse {
  return {
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function toPosCatalogProduct(
  product: CatalogProductResponse,
  deviceId?: string | null,
): PosCatalogProduct {
  const deleted = Boolean(product.deletedAt);
  const assignedToDevice = deleted
    ? false
    : isProductAssignedToDevice(
        product.availabilityMode,
        product.assignedDeviceIds,
        deviceId,
      );
  return {
    id: product.id,
    name: product.name,
    description: product.description ?? null,
    priceCents: product.priceCents,
    currency: product.currency,
    category: product.category,
    imageUrl: product.imageUrl ?? null,
    status: product.status,
    active: deleted ? false : product.active,
    taxRateBps: product.taxRateBps ?? null,
    baseUnit: product.baseUnit ?? null,
    saleUnitLabel: product.saleUnitLabel ?? null,
    availabilityMode: product.availabilityMode,
    assignedToDevice,
    availableOnDevice: !deleted && product.active && assignedToDevice,
    deleted,
    deletedAt: product.deletedAt,
    updatedAt: product.updatedAt,
  };
}

function mapProduct(
  product: typeof catalogProducts.$inferSelect,
  categoryName: string,
): CatalogProductResponse {
  const status: CatalogProductStatus =
    product.status === "inactive" ? "inactive" : "active";
  return {
    id: product.id,
    orgId: product.orgId,
    name: product.name,
    description: product.description ?? null,
    priceCents: product.priceCents,
    currency: product.currency,
    category: { id: product.categoryId, name: categoryName },
    imageUrl: product.imageUrl ?? null,
    status,
    active: status === "active",
    taxRateBps: product.taxRateBps ?? null,
    baseUnit: product.baseUnit ?? null,
    saleUnitLabel: product.saleUnitLabel ?? null,
    availabilityMode: normalizeAvailabilityMode(product.availabilityMode),
    assignedDeviceIds: [],
    assignedDevices: [],
    createdAt: iso(product.createdAt),
    updatedAt: iso(product.updatedAt),
    deletedAt: product.deletedAt ? iso(product.deletedAt) : null,
  };
}

async function attachAvailability(
  orgId: string,
  products: CatalogProductResponse[],
): Promise<CatalogProductResponse[]> {
  const selectedIds = products
    .filter((product) => product.availabilityMode === AVAILABILITY_SELECTED_DEVICES)
    .map((product) => product.id);
  if (selectedIds.length === 0) return products;

  const byProduct = await loadAssignmentsByProduct(orgId, selectedIds);
  const deviceIds = [...new Set([...byProduct.values()].flat())];
  const deviceRows = await loadAssignedDevicesForOrg(orgId, deviceIds);
  const byDevice = new Map(deviceRows.map((row) => [row.id, row]));

  return products.map((product) => {
    if (product.availabilityMode !== AVAILABILITY_SELECTED_DEVICES) return product;
    const assignedDeviceIds = byProduct.get(product.id) ?? [];
    return {
      ...product,
      assignedDeviceIds,
      assignedDevices: assignedDeviceIds
        .map((id) => byDevice.get(id))
        .filter((row): row is CatalogAssignedDevice => Boolean(row)),
    };
  });
}

async function loadOrgCurrency(orgId: string): Promise<CatalogResult<string>> {
  const [row] = await db
    .select({ currency: businessProfiles.currency })
    .from(businessProfiles)
    .where(eq(businessProfiles.orgId, orgId))
    .limit(1);
  const parsed = parseOptionalCurrency(undefined, row?.currency ?? "");
  if (!parsed.ok) return failure(parsed.code, parsed.message, "currency");
  return { ok: true, data: parsed.currency };
}

async function loadOwnedCategory(orgId: string, categoryId: string) {
  const [row] = await db
    .select()
    .from(catalogCategories)
    .where(
      and(eq(catalogCategories.orgId, orgId), eq(catalogCategories.id, categoryId)),
    )
    .limit(1);
  return row ?? null;
}

export async function listCatalogCategories(
  actor: CatalogActor,
): Promise<CatalogCategoryResponse[]> {
  const rows = await db
    .select()
    .from(catalogCategories)
    .where(eq(catalogCategories.orgId, actor.orgId))
    .orderBy(asc(catalogCategories.name), asc(catalogCategories.id));
  return rows.map(mapCategory);
}

export async function createCatalogCategory(
  actor: CatalogActor,
  input: { name?: unknown },
): Promise<CatalogResult<CatalogCategoryResponse>> {
  const name = parseRequiredName(input.name);
  if (!name.ok) return failure(name.code, name.message, "name");

  try {
    const [row] = await db
      .insert(catalogCategories)
      .values({
        orgId: actor.orgId,
        name: name.name,
      })
      .returning();
    return { ok: true, data: mapCategory(row) };
  } catch (err: unknown) {
    if (isUniqueViolation(err)) {
      return failure("CATEGORY_NAME_CONFLICT", "A category with this name already exists.", "name");
    }
    throw err;
  }
}

export async function findOrCreateCatalogCategory(
  actor: CatalogActor,
  input: { name?: unknown },
): Promise<CatalogResult<CatalogCategoryResponse>> {
  const created = await createCatalogCategory(actor, input);
  if (created.ok || created.code !== "CATEGORY_NAME_CONFLICT") return created;

  const name = parseRequiredName(input.name);
  if (!name.ok) return failure(name.code, name.message, "name");
  const [row] = await db
    .select()
    .from(catalogCategories)
    .where(
      and(
        eq(catalogCategories.orgId, actor.orgId),
        sql`lower(${catalogCategories.name}) = ${name.name.toLowerCase()}`,
      ),
    )
    .limit(1);
  if (!row) return failure("CATEGORY_NOT_FOUND", "Category not found.");
  return { ok: true, data: mapCategory(row) };
}

export async function updateCatalogCategory(
  actor: CatalogActor,
  categoryId: string,
  input: { name?: unknown },
): Promise<CatalogResult<CatalogCategoryResponse>> {
  if (!isCatalogUuid(categoryId)) {
    return failure("CATEGORY_NOT_FOUND", "Category not found.");
  }
  const existing = await loadOwnedCategory(actor.orgId, categoryId);
  if (!existing) return failure("CATEGORY_NOT_FOUND", "Category not found.");

  const name = parseRequiredName(input.name);
  if (!name.ok) return failure(name.code, name.message, "name");

  try {
    const [row] = await db
      .update(catalogCategories)
      .set({ name: name.name, updatedAt: new Date() })
      .where(
        and(
          eq(catalogCategories.orgId, actor.orgId),
          eq(catalogCategories.id, categoryId),
        ),
      )
      .returning();
    if (!row) return failure("CATEGORY_NOT_FOUND", "Category not found.");
    return { ok: true, data: mapCategory(row) };
  } catch (err: unknown) {
    if (isUniqueViolation(err)) {
      return failure("CATEGORY_NAME_CONFLICT", "A category with this name already exists.", "name");
    }
    throw err;
  }
}

export async function listCatalogProducts(
  actor: CatalogActor,
  filter: { status?: unknown; includeDeleted?: boolean } = {},
): Promise<CatalogResult<CatalogProductResponse[]>> {
  let statusFilter: CatalogProductStatus | null = null;
  if (filter.status !== undefined && filter.status !== null && filter.status !== "") {
    const parsed = parseStatus(filter.status);
    if (!parsed.ok) return failure(parsed.code, parsed.message, "status");
    statusFilter = parsed.status;
  }

  const conditions = [eq(catalogProducts.orgId, actor.orgId)];
  if (!filter.includeDeleted) conditions.push(isNull(catalogProducts.deletedAt));
  if (statusFilter) conditions.push(eq(catalogProducts.status, statusFilter));

  const rows = await db
    .select({
      product: catalogProducts,
      categoryName: catalogCategories.name,
    })
    .from(catalogProducts)
    .innerJoin(
      catalogCategories,
      eq(catalogProducts.categoryId, catalogCategories.id),
    )
    .where(and(...conditions))
    .orderBy(asc(catalogProducts.name), asc(catalogProducts.id));

  return {
    ok: true,
    data: await attachAvailability(
      actor.orgId,
      rows.map((row) => mapProduct(row.product, row.categoryName)),
    ),
  };
}

export async function getCatalogProduct(
  actor: CatalogActor,
  productId: string,
): Promise<CatalogResult<CatalogProductResponse>> {
  if (!isCatalogUuid(productId)) {
    return failure("PRODUCT_NOT_FOUND", "Product not found.");
  }
  const [row] = await db
    .select({
      product: catalogProducts,
      categoryName: catalogCategories.name,
    })
    .from(catalogProducts)
    .innerJoin(
      catalogCategories,
      eq(catalogProducts.categoryId, catalogCategories.id),
    )
    .where(
      and(
        eq(catalogProducts.orgId, actor.orgId),
        eq(catalogProducts.id, productId),
      ),
    )
    .limit(1);
  if (!row) return failure("PRODUCT_NOT_FOUND", "Product not found.");
  if (row.product.deletedAt) {
    return failure("PRODUCT_DELETED", "Product has been deleted.");
  }
  const [enriched] = await attachAvailability(actor.orgId, [
    mapProduct(row.product, row.categoryName),
  ]);
  return { ok: true, data: enriched };
}

type ProductWriteInput = {
  name?: unknown;
  description?: unknown;
  priceCents?: unknown;
  currency?: unknown;
  categoryId?: unknown;
  imageUrl?: unknown;
  status?: unknown;
  active?: unknown;
  taxRateBps?: unknown;
  baseUnit?: unknown;
  saleUnitLabel?: unknown;
  availabilityMode?: unknown;
  assignedDeviceIds?: unknown;
  deviceIds?: unknown;
  expectedUpdatedAt?: unknown;
};

export async function createCatalogProduct(
  actor: CatalogActor,
  input: ProductWriteInput,
): Promise<CatalogResult<CatalogProductResponse>> {
  const name = parseRequiredName(input.name);
  if (!name.ok) return failure(name.code, name.message, "name");
  const description = parseOptionalDescription(input.description);
  if (!description.ok) return failure(description.code, description.message, "description");
  const price = parsePriceCents(input.priceCents);
  if (!price.ok) return failure(price.code, price.message, "priceCents");

  const orgCurrency = await loadOrgCurrency(actor.orgId);
  if (!orgCurrency.ok) return orgCurrency;
  const currency = parseOptionalCurrency(input.currency, orgCurrency.data);
  if (!currency.ok) return failure(currency.code, currency.message, "currency");

  if (typeof input.categoryId !== "string" || !isCatalogUuid(input.categoryId)) {
    return failure("CATEGORY_NOT_FOUND", "categoryId must be a valid category UUID.", "categoryId");
  }
  const category = await loadOwnedCategory(actor.orgId, input.categoryId);
  if (!category) {
    return failure("CATEGORY_NOT_FOUND", "Category not found for this organization.", "categoryId");
  }

  const image = parseImageUrl(input.imageUrl);
  if (!image.ok) return failure(image.code, image.message, "imageUrl");
  const status = parseStatus(input.status ?? input.active);
  if (!status.ok) return failure(status.code, status.message, "status");
  const tax = parseOptionalTaxRateBps(input.taxRateBps);
  if (!tax.ok) return failure(tax.code, tax.message, "taxRateBps");
  const baseUnit = parseOptionalUnitLabel(input.baseUnit, "baseUnit");
  if (!baseUnit.ok) return failure(baseUnit.code, baseUnit.message, "baseUnit");
  const saleUnit = parseOptionalUnitLabel(input.saleUnitLabel, "saleUnitLabel");
  if (!saleUnit.ok) return failure(saleUnit.code, saleUnit.message, "saleUnitLabel");
  const availability = parseAvailabilityInput(input);
  if ("ok" in availability && availability.ok === false) {
    return failure(availability.code, availability.message, availability.field);
  }
  const createMode =
    !availability.omitted && availability.mode === AVAILABILITY_SELECTED_DEVICES
      ? AVAILABILITY_SELECTED_DEVICES
      : AVAILABILITY_ALL_DEVICES;
  const createDeviceIds =
    createMode === AVAILABILITY_SELECTED_DEVICES && !availability.omitted
      ? availability.deviceIds
      : [];
  if (createMode === AVAILABILITY_SELECTED_DEVICES) {
    const devices = await assertAssignableOrgDevices(actor.orgId, createDeviceIds);
    if (!devices.ok) return failure(devices.code, devices.message, devices.field);
  }

  const row = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(catalogProducts)
      .values({
        orgId: actor.orgId,
        categoryId: category.id,
        name: name.name,
        description: description.description,
        priceCents: price.priceCents,
        currency: currency.currency,
        imageUrl: image.imageUrl,
        status: status.status,
        availabilityMode: createMode,
        taxRateBps: tax.taxRateBps,
        baseUnit: baseUnit.value,
        saleUnitLabel: saleUnit.value,
        // QA-056 — millisecond timestamps like every later update.
        updatedAt: new Date(),
      })
      .returning();
    if (createMode === AVAILABILITY_SELECTED_DEVICES) {
      await replaceProductDeviceAssignments(actor.orgId, created.id, createDeviceIds, tx);
    }
    return created;
  });

  const [enriched] = await attachAvailability(actor.orgId, [mapProduct(row, category.name)]);
  return { ok: true, data: enriched };
}

export async function updateCatalogProduct(
  actor: CatalogActor,
  productId: string,
  input: ProductWriteInput,
): Promise<CatalogResult<CatalogProductResponse>> {
  if (!isCatalogUuid(productId)) {
    return failure("PRODUCT_NOT_FOUND", "Product not found.");
  }

  const current = await getCatalogProduct(actor, productId);
  if (!current.ok) return current;
  if (
    input.expectedUpdatedAt != null &&
    String(input.expectedUpdatedAt).trim() !== "" &&
    String(input.expectedUpdatedAt) !== current.data.updatedAt
  ) {
    return failure(
      "STALE_UPDATE",
      "This product was updated elsewhere. Refresh and retry.",
      "expectedUpdatedAt",
    );
  }

  const patch: Partial<typeof catalogProducts.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) {
    const name = parseRequiredName(input.name);
    if (!name.ok) return failure(name.code, name.message, "name");
    patch.name = name.name;
  }
  if (input.description !== undefined) {
    const description = parseOptionalDescription(input.description);
    if (!description.ok) return failure(description.code, description.message, "description");
    patch.description = description.description;
  }
  if (input.priceCents !== undefined) {
    const price = parsePriceCents(input.priceCents);
    if (!price.ok) return failure(price.code, price.message, "priceCents");
    patch.priceCents = price.priceCents;
  }

  const orgCurrency = await loadOrgCurrency(actor.orgId);
  if (!orgCurrency.ok) return orgCurrency;
  if (input.currency !== undefined) {
    const currency = parseOptionalCurrency(input.currency, orgCurrency.data);
    if (!currency.ok) return failure(currency.code, currency.message, "currency");
    patch.currency = currency.currency;
  }

  let categoryName = current.data.category.name;
  if (input.categoryId !== undefined) {
    if (typeof input.categoryId !== "string" || !isCatalogUuid(input.categoryId)) {
      return failure("CATEGORY_NOT_FOUND", "categoryId must be a valid category UUID.", "categoryId");
    }
    const category = await loadOwnedCategory(actor.orgId, input.categoryId);
    if (!category) {
      return failure("CATEGORY_NOT_FOUND", "Category not found for this organization.", "categoryId");
    }
    patch.categoryId = category.id;
    categoryName = category.name;
  }

  if (input.imageUrl !== undefined) {
    const image = parseImageUrl(input.imageUrl);
    if (!image.ok) return failure(image.code, image.message, "imageUrl");
    patch.imageUrl = image.imageUrl;
  }
  if (input.status !== undefined || input.active !== undefined) {
    const status = parseStatus(input.status ?? input.active);
    if (!status.ok) return failure(status.code, status.message, "status");
    patch.status = status.status;
  }
  if (input.taxRateBps !== undefined) {
    const tax = parseOptionalTaxRateBps(input.taxRateBps);
    if (!tax.ok) return failure(tax.code, tax.message, "taxRateBps");
    patch.taxRateBps = tax.taxRateBps;
  }
  if (input.baseUnit !== undefined) {
    const baseUnit = parseOptionalUnitLabel(input.baseUnit, "baseUnit");
    if (!baseUnit.ok) return failure(baseUnit.code, baseUnit.message, "baseUnit");
    patch.baseUnit = baseUnit.value;
  }
  if (input.saleUnitLabel !== undefined) {
    const saleUnit = parseOptionalUnitLabel(input.saleUnitLabel, "saleUnitLabel");
    if (!saleUnit.ok) return failure(saleUnit.code, saleUnit.message, "saleUnitLabel");
    patch.saleUnitLabel = saleUnit.value;
  }

  const availability = parseAvailabilityInput(input);
  if ("ok" in availability && availability.ok === false) {
    return failure(availability.code, availability.message, availability.field);
  }
  if (!availability.omitted) {
    if (availability.mode === AVAILABILITY_SELECTED_DEVICES) {
      const devices = await assertAssignableOrgDevices(actor.orgId, availability.deviceIds);
      if (!devices.ok) return failure(devices.code, devices.message, devices.field);
    }
    patch.availabilityMode =
      availability.mode === AVAILABILITY_SELECTED_DEVICES
        ? AVAILABILITY_SELECTED_DEVICES
        : AVAILABILITY_ALL_DEVICES;
  }

  const currentUpdatedAt = new Date(current.data.updatedAt);
  const row = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(catalogProducts)
      .set(patch)
      .where(
        and(
          eq(catalogProducts.orgId, actor.orgId),
          eq(catalogProducts.id, productId),
          isNull(catalogProducts.deletedAt),
          // QA-056 — millisecond compare: rows written by DEFAULT NOW() keep
          // microseconds the API never sees (was: always STALE_UPDATE).
          sameMillisecond(catalogProducts.updatedAt, currentUpdatedAt),
        ),
      )
      .returning();
    if (!updated) return null;
    if (!availability.omitted) {
      const deviceIds =
        availability.mode === AVAILABILITY_SELECTED_DEVICES ? availability.deviceIds : [];
      await replaceProductDeviceAssignments(actor.orgId, updated.id, deviceIds, tx);
    }
    return updated;
  });
  if (!row) {
    const again = await getCatalogProduct(actor, productId);
    if (!again.ok) return again;
    return failure(
      "STALE_UPDATE",
      "This product was updated elsewhere. Refresh and retry.",
      "expectedUpdatedAt",
    );
  }

  const [enriched] = await attachAvailability(actor.orgId, [mapProduct(row, categoryName)]);
  return { ok: true, data: enriched };
}

export async function setCatalogProductStatus(
  actor: CatalogActor,
  productId: string,
  status: CatalogProductStatus,
): Promise<CatalogResult<CatalogProductResponse>> {
  return updateCatalogProduct(actor, productId, { status });
}

export type CatalogDeletedProduct = {
  id: string;
  deleted: true;
  deletedAt: string;
};

export async function deleteCatalogProduct(
  actor: CatalogActor,
  productId: string,
): Promise<CatalogResult<CatalogDeletedProduct>> {
  if (!isCatalogUuid(productId)) {
    return failure("PRODUCT_NOT_FOUND", "Product not found.");
  }

  const [row] = await db
    .select({
      id: catalogProducts.id,
      deletedAt: catalogProducts.deletedAt,
    })
    .from(catalogProducts)
    .where(
      and(eq(catalogProducts.orgId, actor.orgId), eq(catalogProducts.id, productId)),
    )
    .limit(1);
  if (!row) return failure("PRODUCT_NOT_FOUND", "Product not found.");
  if (row.deletedAt) {
    return { ok: true, data: { id: row.id, deleted: true, deletedAt: iso(row.deletedAt) } };
  }

  const now = new Date();
  const [updated] = await db
    .update(catalogProducts)
    .set({ deletedAt: now, updatedAt: now })
    .where(
      and(
        eq(catalogProducts.orgId, actor.orgId),
        eq(catalogProducts.id, productId),
        isNull(catalogProducts.deletedAt),
      ),
    )
    .returning({ id: catalogProducts.id, deletedAt: catalogProducts.deletedAt });

  if (!updated?.deletedAt) {
    const [again] = await db
      .select({
        id: catalogProducts.id,
        deletedAt: catalogProducts.deletedAt,
      })
      .from(catalogProducts)
      .where(
        and(eq(catalogProducts.orgId, actor.orgId), eq(catalogProducts.id, productId)),
      )
      .limit(1);
    if (again?.deletedAt) {
      return {
        ok: true,
        data: { id: again.id, deleted: true, deletedAt: iso(again.deletedAt) },
      };
    }
    return failure("PRODUCT_NOT_FOUND", "Product not found.");
  }

  return {
    ok: true,
    data: { id: updated.id, deleted: true, deletedAt: iso(updated.deletedAt) },
  };
}

/**
 * Authoritative Cloud catalog for an authenticated POS device organization.
 * Includes active and inactive products so deactivation can be synchronized.
 */
export async function getPosCatalogForOrg(
  orgId: string,
  deviceId?: string | null,
): Promise<CatalogResult<PosCatalogPayload>> {
  const currencyResult = await loadOrgCurrency(orgId);
  if (!currencyResult.ok) return currencyResult;

  const listed = await listCatalogProducts({ customerId: "", orgId }, { includeDeleted: true });
  if (!listed.ok) return listed;

  const currencyPrecision = getCurrencyPrecision(currencyResult.data);
  if (currencyPrecision == null) {
    return failure(
      "business_currency_invalid",
      "Business currency is not configured.",
      "currency",
    );
  }

  return {
    ok: true,
    data: {
      orgId,
      currency: currencyResult.data,
      currencyPrecision,
      complete: true,
      products: listed.data.map((product) => toPosCatalogProduct(product, deviceId)),
    },
  };
}

/** Catalog mutations never write POS sales, receipts, or payments. */
export function catalogWritesFinancialTables(): boolean {
  return false;
}
