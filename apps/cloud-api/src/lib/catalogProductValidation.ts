import {
  isPosMoneyInteger,
  isSupportedBusinessCurrency,
  normalizeCurrencyCode,
} from "../../../../packages/business-currency/src/index.ts";

export const CATALOG_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CATALOG_PRODUCT_STATUSES = ["active", "inactive"] as const;
export type CatalogProductStatus = (typeof CATALOG_PRODUCT_STATUSES)[number];

const MAX_NAME = 200;
const MAX_DESCRIPTION = 2000;
const MAX_IMAGE_URL = 2048;
const MAX_UNIT_LABEL = 64;

export function isCatalogUuid(value: string): boolean {
  return CATALOG_UUID_RE.test(value);
}

export function rejectBodyOrgId(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  for (const key of Object.keys(body as Record<string, unknown>)) {
    const normalized = key.trim().toLowerCase().replace(/[\s_.-]+/g, "");
    if (
      normalized === "orgid" ||
      normalized === "organizationid" ||
      normalized === "tenantid"
    ) {
      return key;
    }
  }
  return null;
}

export function parseRequiredName(
  value: unknown,
): { ok: true; name: string } | { ok: false; code: string; message: string } {
  if (typeof value !== "string") {
    return { ok: false, code: "invalid_name", message: "name is required." };
  }
  const name = value.trim();
  if (!name) {
    return { ok: false, code: "invalid_name", message: "name is required." };
  }
  if (name.length > MAX_NAME) {
    return {
      ok: false,
      code: "invalid_name",
      message: `name must be at most ${MAX_NAME} characters.`,
    };
  }
  return { ok: true, name };
}

export function parseOptionalDescription(
  value: unknown,
):
  | { ok: true; description: string | null }
  | { ok: false; code: string; message: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, description: null };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      code: "invalid_description",
      message: "description must be a string.",
    };
  }
  const description = value.trim();
  if (description.length > MAX_DESCRIPTION) {
    return {
      ok: false,
      code: "invalid_description",
      message: `description must be at most ${MAX_DESCRIPTION} characters.`,
    };
  }
  return { ok: true, description: description || null };
}

export function parsePriceCents(
  value: unknown,
): { ok: true; priceCents: number } | { ok: false; code: string; message: string } {
  if (!isPosMoneyInteger(value) || value < 0) {
    return {
      ok: false,
      code: "invalid_amount",
      message: "priceCents must be a non-negative integer within PostgreSQL int32 limits.",
    };
  }
  return { ok: true, priceCents: value };
}

export function parseOptionalCurrency(
  value: unknown,
  orgCurrency: string,
): { ok: true; currency: string } | { ok: false; code: string; message: string } {
  const org = normalizeCurrencyCode(orgCurrency);
  if (!isSupportedBusinessCurrency(org)) {
    return {
      ok: false,
      code: "business_currency_invalid",
      message: "Business currency is not configured.",
    };
  }
  if (value === undefined || value === null || value === "") {
    return { ok: true, currency: org };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      code: "currency_mismatch",
      message: "currency must match the organization currency.",
    };
  }
  const incoming = normalizeCurrencyCode(value);
  if (!isSupportedBusinessCurrency(incoming)) {
    return {
      ok: false,
      code: "unsupported_currency",
      message: `Unsupported currency ${incoming}.`,
    };
  }
  if (incoming !== org) {
    return {
      ok: false,
      code: "currency_mismatch",
      message: `Currency ${incoming} does not match business currency ${org}.`,
    };
  }
  return { ok: true, currency: org };
}

export function parseImageUrl(
  value: unknown,
): { ok: true; imageUrl: string | null } | { ok: false; code: string; message: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, imageUrl: null };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      code: "invalid_image",
      message: "imageUrl must be a string.",
    };
  }
  const imageUrl = value.trim();
  if (!imageUrl) return { ok: true, imageUrl: null };
  if (imageUrl.length > MAX_IMAGE_URL) {
    return {
      ok: false,
      code: "invalid_image",
      message: `imageUrl must be at most ${MAX_IMAGE_URL} characters.`,
    };
  }
  const lower = imageUrl.toLowerCase();
  if (lower.startsWith("data:")) {
    return {
      ok: false,
      code: "invalid_image",
      message: "Embedded data URLs are not stored in Cloud catalog. Use an https image URL.",
    };
  }
  if (!/^https?:\/\//i.test(imageUrl)) {
    return {
      ok: false,
      code: "invalid_image",
      message: "imageUrl must be an http or https URL.",
    };
  }
  return { ok: true, imageUrl };
}

export function parseStatus(
  value: unknown,
  fallback: CatalogProductStatus = "active",
):
  | { ok: true; status: CatalogProductStatus }
  | { ok: false; code: string; message: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, status: fallback };
  }
  if (typeof value === "boolean") {
    return { ok: true, status: value ? "active" : "inactive" };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      code: "invalid_status",
      message: "status must be active or inactive.",
    };
  }
  const status = value.trim().toLowerCase();
  if (status === "active" || status === "inactive") {
    return { ok: true, status };
  }
  return {
    ok: false,
    code: "invalid_status",
    message: "status must be active or inactive.",
  };
}

export function parseOptionalTaxRateBps(
  value: unknown,
):
  | { ok: true; taxRateBps: number | null }
  | { ok: false; code: string; message: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, taxRateBps: null };
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000) {
    return {
      ok: false,
      code: "invalid_tax_rate",
      message: "taxRateBps must be an integer between 0 and 100000.",
    };
  }
  return { ok: true, taxRateBps: value };
}

export function parseOptionalUnitLabel(
  value: unknown,
  field: "baseUnit" | "saleUnitLabel",
): { ok: true; value: string | null } | { ok: false; code: string; message: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      code: "invalid_unit",
      message: `${field} must be a string.`,
    };
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_UNIT_LABEL) {
    return {
      ok: false,
      code: "invalid_unit",
      message: `${field} must be at most ${MAX_UNIT_LABEL} characters.`,
    };
  }
  return { ok: true, value: trimmed || null };
}
