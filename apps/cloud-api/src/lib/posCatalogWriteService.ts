import { and, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { catalogProductSources } from "../db/schema/catalogProductSources.js";
import type { PosDeviceAuthContext } from "./posDeviceAuth.js";
import {
  createCatalogProduct,
  findOrCreateCatalogCategory,
  getCatalogProduct,
  updateCatalogProduct,
  type CatalogProductResponse,
  type CatalogResult,
} from "./catalogProductService.js";
import {
  assignCreatedProductToSourceDevice,
  stripAvailabilityWriteFields,
} from "./catalogAvailability.js";
import { isCatalogUuid } from "./catalogProductValidation.js";

function failure(code: string, message: string, field?: string) {
  return { ok: false as const, code, message, ...(field ? { field } : {}) };
}

function actorFromDevice(ctx: PosDeviceAuthContext) {
  return { customerId: ctx.customerId || "", orgId: ctx.orgId };
}

function parseLocalProductId(value: unknown) {
  const id = String(value ?? "").trim();
  if (!id || id.length > 80) return null;
  return id;
}

function isStale(expectedUpdatedAt: unknown, current: string) {
  if (expectedUpdatedAt == null || expectedUpdatedAt === "") return false;
  const expected = String(expectedUpdatedAt);
  return expected !== current;
}

async function loadSource(
  orgId: string,
  deviceId: string,
  localProductId: string,
) {
  const [row] = await db
    .select()
    .from(catalogProductSources)
    .where(
      and(
        eq(catalogProductSources.orgId, orgId),
        eq(catalogProductSources.deviceId, deviceId),
        eq(catalogProductSources.localProductId, localProductId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function rememberSource(
  orgId: string,
  deviceId: string,
  localProductId: string,
  productId: string,
) {
  const existing = await loadSource(orgId, deviceId, localProductId);
  if (existing) return existing;
  try {
    const [row] = await db
      .insert(catalogProductSources)
      .values({
        orgId,
        deviceId,
        localProductId,
        productId,
      })
      .returning();
    return row;
  } catch {
    return loadSource(orgId, deviceId, localProductId);
  }
}

export async function upsertPosCatalogProduct(
  ctx: PosDeviceAuthContext,
  input: Record<string, unknown>,
): Promise<CatalogResult<CatalogProductResponse & { source: { deviceId: string; localProductId: string } }>> {
  const localProductId = parseLocalProductId(input.sourceLocalProductId ?? input.localProductId);
  if (!localProductId) {
    return failure("invalid_source", "sourceLocalProductId is required.", "sourceLocalProductId");
  }

  const actor = actorFromDevice(ctx);
  const category = await findOrCreateCatalogCategory(actor, {
    name: input.categoryName ?? input.category,
  });
  if (!category.ok) return category;

  const source = await loadSource(ctx.orgId, ctx.deviceId, localProductId);
  if (source) {
    const current = await getCatalogProduct(actor, source.productId);
    if (!current.ok) return current;
    if (isStale(input.expectedUpdatedAt, current.data.updatedAt)) {
      return failure(
        "STALE_UPDATE",
        "Cloud catalog was updated more recently. Refresh and retry.",
        "expectedUpdatedAt",
      );
    }
    const updated = await updateCatalogProduct(actor, source.productId, {
      ...stripAvailabilityWriteFields(input),
      categoryId: category.data.id,
    });
    if (!updated.ok) return updated;
    return {
      ok: true,
      data: {
        ...updated.data,
        source: { deviceId: ctx.deviceId, localProductId },
      },
    };
  }

  const created = await createCatalogProduct(actor, {
    ...stripAvailabilityWriteFields(input),
    categoryId: category.data.id,
  });
  if (!created.ok) return created;
  const assigned = await assignCreatedProductToSourceDevice(
    ctx.orgId,
    created.data.id,
    ctx.deviceId,
  );
  if (!assigned.ok) return assigned;
  await rememberSource(ctx.orgId, ctx.deviceId, localProductId, created.data.id);
  return {
    ok: true,
    data: {
      ...created.data,
      source: { deviceId: ctx.deviceId, localProductId },
    },
  };
}

export async function updateMappedPosCatalogProduct(
  ctx: PosDeviceAuthContext,
  productId: string,
  input: Record<string, unknown>,
): Promise<CatalogResult<CatalogProductResponse>> {
  if (!isCatalogUuid(productId)) {
    return failure("PRODUCT_NOT_FOUND", "Product not found.");
  }
  const actor = actorFromDevice(ctx);
  const current = await getCatalogProduct(actor, productId);
  if (!current.ok) return current;
  if (isStale(input.expectedUpdatedAt, current.data.updatedAt)) {
    return failure(
      "STALE_UPDATE",
      "Cloud catalog was updated more recently. Refresh and retry.",
      "expectedUpdatedAt",
    );
  }
  let categoryId = input.categoryId;
  if (input.categoryName != null || input.category != null) {
    const category = await findOrCreateCatalogCategory(actor, {
      name: input.categoryName ?? input.category,
    });
    if (!category.ok) return category;
    categoryId = category.data.id;
  }
  return updateCatalogProduct(actor, productId, {
    ...stripAvailabilityWriteFields(input),
    categoryId,
  });
}

export async function linkPosCatalogProduct(
  ctx: PosDeviceAuthContext,
  input: Record<string, unknown>,
): Promise<CatalogResult<CatalogProductResponse & { source: { deviceId: string; localProductId: string } }>> {
  const localProductId = parseLocalProductId(input.sourceLocalProductId ?? input.localProductId);
  const productId = String(input.cloudProductId ?? input.productId ?? "").trim();
  if (!localProductId) {
    return failure("invalid_source", "sourceLocalProductId is required.", "sourceLocalProductId");
  }
  if (!isCatalogUuid(productId)) {
    return failure("PRODUCT_NOT_FOUND", "Product not found.", "cloudProductId");
  }
  const actor = actorFromDevice(ctx);
  const current = await getCatalogProduct(actor, productId);
  if (!current.ok) return current;
  const existing = await loadSource(ctx.orgId, ctx.deviceId, localProductId);
  if (existing && existing.productId !== productId) {
    return failure(
      "SOURCE_CONFLICT",
      "This local product is already linked to a different Cloud product.",
    );
  }
  await rememberSource(ctx.orgId, ctx.deviceId, localProductId, productId);
  return {
    ok: true,
    data: {
      ...current.data,
      source: { deviceId: ctx.deviceId, localProductId },
    },
  };
}
