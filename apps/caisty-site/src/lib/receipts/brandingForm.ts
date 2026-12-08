/**
 * RECEIPT.BRANDING.CLOUD.1 — pure helpers for the Portal receipt branding form
 * (save payload, validation, error messages). Kept free of React for tests.
 */
import type { PortalReceiptBranding, PortalReceiptBrandingSave } from "../portalApi";
import type { BrandingImageRejection, PreparedBrandingImage } from "./brandingImage";

export const BRANDING_TEXT_MAX = 500;

export type BrandingTexts = {
  errUnsupported: string;
  errEmpty: string;
  errDecode: string;
  errTooLarge: string;
  errQrLossless: string;
  errConflict: string;
  errForbidden: string;
  errUnavailable: string;
  errSave: string;
  errAsset: string;
  errTextTooLong: string;
};

export type BrandingImageSlot = {
  /** Reference that will be saved (null = no image). */
  sha256: string | null;
  /** Data URL for preview (loaded from Cloud or freshly prepared). */
  dataUrl: string | null;
  /** Set when a new image was prepared locally and still has to be uploaded. */
  prepared: PreparedBrandingImage | null;
};

export type BrandingFormValue = {
  logo: BrandingImageSlot;
  footerImage: BrandingImageSlot;
  footerNote: string;
  footerPromoText: string;
};

export const EMPTY_SLOT: BrandingImageSlot = { sha256: null, dataUrl: null, prepared: null };

export function formFromBranding(branding: PortalReceiptBranding | null): BrandingFormValue {
  if (!branding || !branding.configured) {
    return { logo: EMPTY_SLOT, footerImage: EMPTY_SLOT, footerNote: "", footerPromoText: "" };
  }
  return {
    logo: { sha256: branding.logoSha256, dataUrl: null, prepared: null },
    footerImage: { sha256: branding.footerImageSha256, dataUrl: null, prepared: null },
    footerNote: branding.footerNote ?? "",
    footerPromoText: branding.footerPromoText ?? "",
  };
}

/** Character count as the server counts it (code points). */
export function brandingTextLength(text: string): number {
  return [...text.replace(/\r\n?/g, "\n").trim()].length;
}

export function brandingTextTooLong(text: string): boolean {
  return brandingTextLength(text) > BRANDING_TEXT_MAX;
}

function cleanText(text: string): string | null {
  const v = text.replace(/\r\n?/g, "\n").trim();
  return v ? v : null;
}

/** The PUT payload; expectedVersion is the version the form was loaded from. */
export function buildBrandingSave(expectedVersion: number, form: BrandingFormValue): PortalReceiptBrandingSave {
  return {
    expectedVersion,
    logoSha256: form.logo.sha256,
    footerImageSha256: form.footerImage.sha256,
    footerNote: cleanText(form.footerNote),
    footerPromoText: cleanText(form.footerPromoText),
  };
}

/** Slots whose prepared image must be uploaded before the PUT (deduplicated). */
export function pendingUploads(form: BrandingFormValue): PreparedBrandingImage[] {
  const out: PreparedBrandingImage[] = [];
  for (const slot of [form.logo, form.footerImage]) {
    if (slot.prepared && slot.sha256 === slot.prepared.sha256 && !out.some((p) => p.sha256 === slot.sha256)) {
      out.push(slot.prepared);
    }
  }
  return out;
}

export function isBrandingDirty(server: PortalReceiptBranding | null, form: BrandingFormValue): boolean {
  const base = buildBrandingSave(0, formFromBranding(server));
  const next = buildBrandingSave(0, form);
  return (
    base.logoSha256 !== next.logoSha256 ||
    base.footerImageSha256 !== next.footerImageSha256 ||
    base.footerNote !== next.footerNote ||
    base.footerPromoText !== next.footerPromoText ||
    !server?.configured
  );
}

export function imageRejectionMessage(reason: BrandingImageRejection["reason"], tr: BrandingTexts): string {
  switch (reason) {
    case "unsupported_format":
      return tr.errUnsupported;
    case "empty":
      return tr.errEmpty;
    case "decode_failed":
      return tr.errDecode;
    case "qr_cannot_reduce_losslessly":
      return tr.errQrLossless;
    case "too_large":
    default:
      return tr.errTooLarge;
  }
}

/** Message for a failed save; the previous branding is always unchanged. */
export function brandingSaveErrorMessage(
  err: { status?: number; code?: string; field?: string; reason?: string },
  tr: BrandingTexts,
): string {
  if (err.status === 409 || err.code === "version_conflict") return tr.errConflict;
  if (err.status === 403) return tr.errForbidden;
  if (err.status === 503 || err.code === "storage_unavailable") return tr.errUnavailable;
  if (err.code === "asset_not_found" || err.code === "invalid_asset") return tr.errAsset;
  if (err.code === "invalid_branding" && err.reason === "too_long") {
    return tr.errTextTooLong.replace("{max}", String(BRANDING_TEXT_MAX));
  }
  return tr.errSave;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KiB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MiB`;
}
