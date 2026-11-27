import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import { db } from "../db/client.js";
import { catalogProductImages } from "../db/schema/catalogProductSources.js";
import { env } from "../config/env.js";
import {
  CATALOG_IMAGE_TYPES,
  decodeCatalogImagePayload,
} from "./catalogImageCodec.js";

const packageRoot = path.resolve(fileURLToPath(import.meta.url), "../..", "..");
export const CATALOG_IMAGE_DIR = path.join(packageRoot, "data", "catalog-images");

function resolveInsideCatalogDir(storageKey: string) {
  const resolvedRoot = path.resolve(CATALOG_IMAGE_DIR);
  const resolved = path.resolve(resolvedRoot, storageKey);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (resolved !== resolvedRoot && !resolved.startsWith(prefix)) return null;
  return resolved;
}

function publicImageUrl(imageId: string) {
  const base = String(env.PUBLIC_API_BASE_URL || "http://127.0.0.1:3333").replace(/\/$/, "");
  return `${base}/public/catalog-media/${imageId}`;
}

export async function storePosCatalogImage(input: {
  orgId: string;
  productId?: string | null;
  dataUrl?: unknown;
  bytesBase64?: unknown;
}) {
  const decoded = decodeCatalogImagePayload(input);
  if (!decoded.ok) return decoded;

  const imageId = randomUUID();
  const ext = CATALOG_IMAGE_TYPES[decoded.contentType].ext;
  const orgDir = String(input.orgId || "").replace(/[^0-9a-f-]/gi, "");
  if (!/^[0-9a-f-]{36}$/i.test(orgDir)) {
    return { ok: false as const, code: "invalid_org", message: "Invalid organization for image storage." };
  }
  const rel = `${orgDir}/${imageId}.${ext}`;
  const abs = resolveInsideCatalogDir(rel);
  if (!abs) {
    return { ok: false as const, code: "invalid_image", message: "Invalid image storage path." };
  }
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, decoded.bytes);

  const [row] = await db
    .insert(catalogProductImages)
    .values({
      id: imageId,
      orgId: input.orgId,
      productId: input.productId || null,
      contentType: decoded.contentType,
      byteSize: decoded.bytes.length,
      width: decoded.width,
      height: decoded.height,
      storageKey: rel.replaceAll("\\", "/"),
    })
    .returning();

  return {
    ok: true as const,
    data: {
      imageId: row.id,
      contentType: row.contentType,
      byteSize: row.byteSize,
      imageUrl: publicImageUrl(row.id),
    },
  };
}

export async function loadPublicCatalogImage(imageId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(imageId)) return null;
  const [row] = await db
    .select()
    .from(catalogProductImages)
    .where(eq(catalogProductImages.id, imageId))
    .limit(1);
  if (!row) return null;
  const abs = resolveInsideCatalogDir(row.storageKey);
  if (!abs) return null;
  try {
    const bytes = await readFile(abs);
    return { bytes, contentType: row.contentType };
  } catch {
    return null;
  }
}
