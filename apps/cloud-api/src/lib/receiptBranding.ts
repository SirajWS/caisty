/**
 * RECEIPT.BRANDING.CLOUD.1 — organization-wide receipt branding (migration 050).
 *
 * One current configuration per organization: logo and custom footer QR /
 * image (references into the 049 content-addressed asset storage of the SAME
 * organization), footer note and promotional text. Managed by the
 * organization owner in the Business Portal; every POS device of the
 * organization pulls it and applies it to FUTURE receipts only (each receipt
 * keeps its own frozen presentation, 049).
 *
 * - Not configured (no row) → devices keep their local branding. No device's
 *   branding is ever chosen as the organization default automatically.
 * - Versioned: a save names the version it edits (`expectedVersion`, 0 for
 *   the first save); a concurrent / stale save gets `version_conflict`.
 * - Until migration 050 is applied every function here is inert.
 */
import { and, eq, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { orgReceiptBranding, type OrgReceiptBrandingRow } from "../db/schema/receiptBranding.js";
import { existingReceiptAssets, receiptPresentationStorageAvailable } from "./receiptPresentation.js";

export const RECEIPT_BRANDING_TEXT_MAX = 500;
const SHA256_HEX = /^[0-9a-f]{64}$/;
// Control characters except tab / newline.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

export type ReceiptBrandingValue = {
  logoSha256: string | null;
  footerImageSha256: string | null;
  footerNote: string | null;
  footerPromoText: string | null;
};

export type ReceiptBrandingPublic =
  | { configured: false; version: 0 }
  | ({ configured: true; version: number; updatedAt: string } & ReceiptBrandingValue);

export type ParsedReceiptBrandingSave =
  | { ok: true; expectedVersion: number; value: ReceiptBrandingValue }
  | { ok: false; field: string; reason: string };

function parseSha(raw: unknown, field: string): { ok: true; value: string | null } | { ok: false; field: string; reason: string } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null };
  if (typeof raw !== "string" || !SHA256_HEX.test(raw)) return { ok: false, field, reason: "invalid_sha256" };
  return { ok: true, value: raw };
}

function parseText(raw: unknown, field: string): { ok: true; value: string | null } | { ok: false; field: string; reason: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, field, reason: "not_text" };
  const value = raw.replace(/\r\n?/g, "\n").replace(CONTROL, "").trim();
  if ([...value].length > RECEIPT_BRANDING_TEXT_MAX) return { ok: false, field, reason: "too_long" };
  return { ok: true, value: value || null };
}

/** Validate a branding save request (Portal PUT body). */
export function parseReceiptBrandingSave(raw: unknown): ParsedReceiptBrandingSave {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, field: "body", reason: "not_object" };
  const body = raw as Record<string, unknown>;
  const expectedVersion = body.expectedVersion;
  if (typeof expectedVersion !== "number" || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
    return { ok: false, field: "expectedVersion", reason: "invalid_version" };
  }
  const logo = parseSha(body.logoSha256, "logoSha256");
  if (!logo.ok) return logo;
  const footer = parseSha(body.footerImageSha256, "footerImageSha256");
  if (!footer.ok) return footer;
  const note = parseText(body.footerNote, "footerNote");
  if (!note.ok) return note;
  const promo = parseText(body.footerPromoText, "footerPromoText");
  if (!promo.ok) return promo;
  return {
    ok: true,
    expectedVersion,
    value: {
      logoSha256: logo.value,
      footerImageSha256: footer.value,
      footerNote: note.value,
      footerPromoText: promo.value,
    },
  };
}

export function receiptBrandingPublic(row: OrgReceiptBrandingRow | null | undefined): ReceiptBrandingPublic {
  if (!row) return { configured: false, version: 0 };
  return {
    configured: true,
    version: row.version,
    logoSha256: row.logoSha256 ?? null,
    footerImageSha256: row.footerImageSha256 ?? null,
    footerNote: row.footerNote ?? null,
    footerPromoText: row.footerPromoText ?? null,
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

// ---------------------------------------------------------------------------

let availability: { value: boolean; checkedAt: number } | null = null;
const RECHECK_MS = 60_000;

/** True once 049 and 050 exist. Cached; a missing table is re-checked every minute. */
export async function receiptBrandingStorageAvailable(): Promise<boolean> {
  const now = Date.now();
  if (availability && (availability.value || now - availability.checkedAt < RECHECK_MS)) {
    return availability.value;
  }
  let ok = false;
  try {
    if (await receiptPresentationStorageAvailable()) {
      const rows = (await db.execute(sql`
        SELECT (to_regclass('public.org_receipt_branding') IS NOT NULL
            AND to_regclass('public.org_receipt_branding_history') IS NOT NULL) AS ok`)) as unknown as Array<{ ok: boolean }>;
      ok = rows?.[0]?.ok === true;
    }
  } catch {
    ok = false;
  }
  availability = { value: ok, checkedAt: now };
  return ok;
}

/** Tests only. */
export function setReceiptBrandingStorageAvailableForTests(value: boolean | null) {
  availability = value == null ? null : { value, checkedAt: Date.now() };
}

/** Current branding of an organization; null when 050 is missing. */
export async function loadReceiptBranding(orgId: string): Promise<ReceiptBrandingPublic | null> {
  if (!(await receiptBrandingStorageAvailable())) return null;
  const [row] = await db
    .select()
    .from(orgReceiptBranding)
    .where(eq(orgReceiptBranding.orgId, orgId))
    .limit(1);
  return receiptBrandingPublic(row);
}

export type SaveReceiptBrandingResult =
  | { ok: true; branding: ReceiptBrandingPublic }
  | { ok: false; code: "version_conflict"; current: ReceiptBrandingPublic }
  | { ok: false; code: "asset_not_found"; missing: string[] }
  | { ok: false; code: "unavailable" };

function isForeignKeyViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23503" || e?.cause?.code === "23503";
}

/**
 * Save a new version. `expectedVersion` is the version the editor started
 * from (0 = not configured yet); anything else wins → `version_conflict`.
 * Image references must already be assets of this organization.
 */
export async function saveReceiptBranding(input: {
  orgId: string;
  customerId: string | null;
  expectedVersion: number;
  value: ReceiptBrandingValue;
}): Promise<SaveReceiptBrandingResult> {
  if (!(await receiptBrandingStorageAvailable())) return { ok: false, code: "unavailable" };
  const refs = [input.value.logoSha256, input.value.footerImageSha256].filter((s): s is string => Boolean(s));
  if (refs.length) {
    const held = await existingReceiptAssets(input.orgId, refs);
    const missing = refs.filter((sha) => !held.has(sha));
    if (missing.length) return { ok: false, code: "asset_not_found", missing };
  }
  const values = {
    logoSha256: input.value.logoSha256,
    footerImageSha256: input.value.footerImageSha256,
    footerNote: input.value.footerNote,
    footerPromoText: input.value.footerPromoText,
    updatedByCustomerId: input.customerId,
  };
  try {
    let row: OrgReceiptBrandingRow | undefined;
    if (input.expectedVersion === 0) {
      [row] = await db
        .insert(orgReceiptBranding)
        .values({ orgId: input.orgId, version: 1, ...values })
        .onConflictDoNothing({ target: orgReceiptBranding.orgId })
        .returning();
    } else {
      [row] = await db
        .update(orgReceiptBranding)
        .set({ version: input.expectedVersion + 1, ...values })
        .where(and(eq(orgReceiptBranding.orgId, input.orgId), eq(orgReceiptBranding.version, input.expectedVersion)))
        .returning();
    }
    if (row) return { ok: true, branding: receiptBrandingPublic(row) };
  } catch (err) {
    if (isForeignKeyViolation(err)) return { ok: false, code: "asset_not_found", missing: refs };
    throw err;
  }
  const current = (await loadReceiptBranding(input.orgId)) ?? { configured: false, version: 0 };
  return { ok: false, code: "version_conflict", current };
}
