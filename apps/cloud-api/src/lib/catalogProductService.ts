import { and, asc, eq, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { businessProfiles } from "../db/schema/businessProfiles.js";
import {
  catalogCategories,
  catalogProducts,
} from "../db/schema/catalogProducts.js";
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
  createdAt: string;
  updatedAt: string;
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

function toPosCatalogProduct(product: CatalogProductResponse): PosCatalogProduct {
  return {
    id: product.id,
    name: product.name,
    description: product.description ?? null,
    priceCents: product.priceCents,
    currency: product.currency,
    category: product.category,
    imageUrl: product.imageUrl ?? null,
    status: product.status,
    active: product.active,
    taxRateBps: product.taxRateBps ?? null,
    baseUnit: product.baseUnit ?? null,
    saleUnitLabel: product.saleUnitLabel ?? null,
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
    createdAt: iso(product.createdAt),
    updatedAt: iso(product.updatedAt),
  };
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
  filter: { status?: unknown } = {},
): Promise<CatalogResult<CatalogProductResponse[]>> {
  let statusFilter: CatalogProductStatus | null = null;
  if (filter.status !== undefined && filter.status !== null && filter.status !== "") {
    const parsed = parseStatus(filter.status);
    if (!parsed.ok) return failure(parsed.code, parsed.message, "status");
    statusFilter = parsed.status;
  }

  const conditions = [eq(catalogProducts.orgId, actor.orgId)];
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
    data: rows.map((row) => mapProduct(row.product, row.categoryName)),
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
  return { ok: true, data: mapProduct(row.product, row.categoryName) };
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

  const [row] = await db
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
      taxRateBps: tax.taxRateBps,
      baseUnit: baseUnit.value,
      saleUnitLabel: saleUnit.value,
    })
    .returning();

  return { ok: true, data: mapProduct(row, category.name) };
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

  const [row] = await db
    .update(catalogProducts)
    .set(patch)
    .where(
      and(eq(catalogProducts.orgId, actor.orgId), eq(catalogProducts.id, productId)),
    )
    .returning();
  if (!row) return failure("PRODUCT_NOT_FOUND", "Product not found.");
  return { ok: true, data: mapProduct(row, categoryName) };
}

export async function setCatalogProductStatus(
  actor: CatalogActor,
  productId: string,
  status: CatalogProductStatus,
): Promise<CatalogResult<CatalogProductResponse>> {
  return updateCatalogProduct(actor, productId, { status });
}

/**
 * Authoritative Cloud catalog for an authenticated POS device organization.
 * Includes active and inactive products so deactivation can be synchronized.
 */
export async function getPosCatalogForOrg(
  orgId: string,
): Promise<CatalogResult<PosCatalogPayload>> {
  const currencyResult = await loadOrgCurrency(orgId);
  if (!currencyResult.ok) return currencyResult;

  const listed = await listCatalogProducts({ customerId: "", orgId }, {});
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
      products: listed.data.map(toPosCatalogProduct),
    },
  };
}

/** Catalog mutations never write POS sales, receipts, or payments. */
export function catalogWritesFinancialTables(): boolean {
  return false;
}
