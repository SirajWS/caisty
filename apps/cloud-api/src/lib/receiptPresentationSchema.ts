/**
 * RECEIPT.PRESENTATION.CLOUD.1 — pure validation of receipt presentations and
 * receipt images (no database access; safe for the sync validator).
 */
import { createHash } from "node:crypto";

export const RECEIPT_PRESENTATION_VERSION = 1;
export const RECEIPT_PRESENTATION_MAX_BYTES = 16384;
export const RECEIPT_ASSET_MAX_BYTES = 524288;
export const RECEIPT_ASSET_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type ReceiptAssetMime = (typeof RECEIPT_ASSET_MIME_TYPES)[number];

const ISSUER_FIELDS = [
  "brand",
  "legalName",
  "addressLine1",
  "postalCode",
  "city",
  "country",
  "phone",
  "vatId",
  "taxNumber",
] as const;
type IssuerField = (typeof ISSUER_FIELDS)[number];

export type ReceiptPresentationV1 = {
  v: 1;
  issuer: Partial<Record<IssuerField, string>>;
  branding: {
    logoSha256?: string;
    footerNote?: string;
    footerPromoText?: string;
    footerQrMode?: "auto" | "upload";
    footerQrLink?: string;
    footerImageSha256?: string;
  };
  station?: { code?: string; name?: string };
  queueNumber?: number;
};

export type ParsedReceiptPresentation =
  | { ok: true; value: ReceiptPresentationV1; sha256: string }
  | { ok: false; reason: string };

const SHA256_HEX = /^[0-9a-f]{64}$/;
const STATION_CODE = /^[A-Za-z0-9-]{1,16}$/;
// Any key that could carry an amount is refused (presentation is never financial).
const MONEY_KEY = /(cents|minor|amount|total|price|gross|subtotal|discount|^net|^tax$|^vat$|balance)/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function containsMoneyKey(value: unknown, depth = 0): boolean {
  if (depth > 4 || !value || typeof value !== "object") return false;
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (MONEY_KEY.test(key)) return true;
    if (containsMoneyKey(inner, depth + 1)) return true;
  }
  return false;
}

function cleanText(value: unknown, max: number): string | null | undefined {
  if (value == null || value === "") return undefined;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return undefined;
  // eslint-disable-next-line no-control-regex
  if (text.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
  return text;
}

/** Stable JSON (sorted keys) — the basis of `snapshot_sha256`. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Validate a POS presentation. Unknown keys are dropped; a wrong type, an
 * oversize value, a malformed image reference, an unsafe link or a money key
 * rejects the whole presentation (the sale itself is never rejected).
 */
export function parseReceiptPresentation(raw: unknown): ParsedReceiptPresentation {
  if (!isPlainObject(raw)) return { ok: false, reason: "not_object" };
  if (raw.v !== RECEIPT_PRESENTATION_VERSION) return { ok: false, reason: "unsupported_version" };
  if (containsMoneyKey(raw)) return { ok: false, reason: "money_field" };

  const issuer: ReceiptPresentationV1["issuer"] = {};
  if (raw.issuer != null) {
    if (!isPlainObject(raw.issuer)) return { ok: false, reason: "issuer_invalid" };
    for (const field of ISSUER_FIELDS) {
      const text = cleanText(raw.issuer[field], 200);
      if (text === null) return { ok: false, reason: `issuer_${field}_invalid` };
      if (text) issuer[field] = text;
    }
  }

  const branding: ReceiptPresentationV1["branding"] = {};
  if (raw.branding != null) {
    if (!isPlainObject(raw.branding)) return { ok: false, reason: "branding_invalid" };
    const b = raw.branding;
    for (const key of ["logoSha256", "footerImageSha256"] as const) {
      if (b[key] == null || b[key] === "") continue;
      if (typeof b[key] !== "string" || !SHA256_HEX.test(b[key] as string)) {
        return { ok: false, reason: `${key}_invalid` };
      }
      branding[key] = b[key] as string;
    }
    for (const key of ["footerNote", "footerPromoText"] as const) {
      const text = cleanText(b[key], 500);
      if (text === null) return { ok: false, reason: `${key}_invalid` };
      if (text) branding[key] = text;
    }
    if (b.footerQrMode != null) {
      if (b.footerQrMode !== "auto" && b.footerQrMode !== "upload") {
        return { ok: false, reason: "footerQrMode_invalid" };
      }
      branding.footerQrMode = b.footerQrMode;
    }
    const link = cleanText(b.footerQrLink, 500);
    if (link === null) return { ok: false, reason: "footerQrLink_invalid" };
    if (link) {
      if (!/^https?:\/\/[^\s]+$/i.test(link)) return { ok: false, reason: "footerQrLink_invalid" };
      branding.footerQrLink = link;
    }
  }

  const value: ReceiptPresentationV1 = { v: 1, issuer, branding };

  if (raw.station != null) {
    if (!isPlainObject(raw.station)) return { ok: false, reason: "station_invalid" };
    const code = cleanText(raw.station.code, 16);
    const name = cleanText(raw.station.name, 80);
    if (code === null || (code && !STATION_CODE.test(code))) return { ok: false, reason: "station_code_invalid" };
    if (name === null) return { ok: false, reason: "station_name_invalid" };
    if (code || name) value.station = { ...(code ? { code: code.toUpperCase() } : {}), ...(name ? { name } : {}) };
  }

  if (raw.queueNumber != null && raw.queueNumber !== "") {
    const queue = typeof raw.queueNumber === "string" && /^\d{1,5}$/.test(raw.queueNumber)
      ? Number(raw.queueNumber)
      : raw.queueNumber;
    if (typeof queue !== "number" || !Number.isInteger(queue) || queue < 0 || queue > 99999) {
      return { ok: false, reason: "queueNumber_invalid" };
    }
    value.queueNumber = queue;
  }

  const json = canonicalJson(value);
  if (Buffer.byteLength(json, "utf8") > RECEIPT_PRESENTATION_MAX_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  return { ok: true, value, sha256: sha256Hex(json) };
}


const MAGIC: Record<ReceiptAssetMime, (b: Buffer) => boolean> = {
  "image/png": (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) =>
    b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};

export type ParsedReceiptAsset =
  | { ok: true; mimeType: ReceiptAssetMime; bytes: Buffer; sha256: string; dataUrl: string }
  | { ok: false; reason: string };

/**
 * A canonical data URL `data:<mime>;base64,<base64>` whose SHA-256 must equal
 * the claimed reference. PNG, JPEG, WebP only (checked by magic bytes), ≤ 512 KiB.
 */
export function parseReceiptAssetDataUrl(dataUrl: unknown, claimedSha256: string): ParsedReceiptAsset {
  if (!SHA256_HEX.test(claimedSha256)) return { ok: false, reason: "sha256_invalid" };
  if (typeof dataUrl !== "string") return { ok: false, reason: "data_url_missing" };
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) return { ok: false, reason: "data_url_not_canonical" };
  const mimeType = match[1] as ReceiptAssetMime;
  const bytes = Buffer.from(match[2], "base64");
  // Canonical base64 only, so the stored bytes reproduce the referenced URL exactly.
  if (bytes.toString("base64") !== match[2]) return { ok: false, reason: "data_url_not_canonical" };
  if (bytes.length < 1 || bytes.length > RECEIPT_ASSET_MAX_BYTES) return { ok: false, reason: "too_large" };
  if (!MAGIC[mimeType](bytes)) return { ok: false, reason: "content_type_mismatch" };
  const sha256 = sha256Hex(dataUrl);
  if (sha256 !== claimedSha256) return { ok: false, reason: "sha256_mismatch" };
  return { ok: true, mimeType, bytes, sha256, dataUrl };
}

export function receiptAssetDataUrl(mimeType: string, bytes: Buffer): string {
  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

