import { describe, expect, it } from "vitest";
import {
  EMPTY_SLOT,
  brandingSaveErrorMessage,
  brandingTextLength,
  brandingTextTooLong,
  buildBrandingSave,
  formFromBranding,
  isBrandingDirty,
  pendingUploads,
  type BrandingTexts,
} from "./brandingForm";
import type { PreparedBrandingImage } from "./brandingImage";
import { portalEn } from "../translations/portal/en";
import { portalDe } from "../translations/portal/de";
import { portalFr } from "../translations/portal/fr";
import { portalAr } from "../translations/portal/ar";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const tr = portalEn.business.receiptBranding as BrandingTexts;

const configured = {
  configured: true as const,
  version: 3,
  logoSha256: SHA_A,
  footerImageSha256: SHA_B,
  footerNote: "Thanks",
  footerPromoText: null,
  updatedAt: "2026-12-08T10:00:00.000Z",
};

function prepared(sha256: string): PreparedBrandingImage {
  return {
    ok: true,
    dataUrl: "data:image/png;base64,AAAA",
    sha256,
    mimeType: "image/png",
    byteSize: 3,
    width: 1,
    height: 1,
    originalByteSize: 3,
    originalWidth: 1,
    originalHeight: 1,
    method: "original",
    verifiedLossless: true,
  };
}

describe("brandingForm", () => {
  it("builds the save payload with the loaded version; empty text becomes null", () => {
    const form = { ...formFromBranding(configured), footerNote: "  Merci\r\n ", footerPromoText: "   " };
    expect(buildBrandingSave(3, form)).toEqual({
      expectedVersion: 3,
      logoSha256: SHA_A,
      footerImageSha256: SHA_B,
      footerNote: "Merci",
      footerPromoText: null,
    });
  });

  it("explicit image removal sends null (not the old reference)", () => {
    const form = { ...formFromBranding(configured), logo: EMPTY_SLOT };
    expect(buildBrandingSave(3, form).logoSha256).toBeNull();
    expect(isBrandingDirty(configured, form)).toBe(true);
  });

  it("uploads only newly prepared images, once each", () => {
    const base = formFromBranding(configured);
    expect(pendingUploads(base)).toEqual([]);
    const p = prepared(SHA_A.replace(/a/g, "c"));
    const form = {
      ...base,
      logo: { sha256: p.sha256, dataUrl: p.dataUrl, prepared: p },
      footerImage: { sha256: p.sha256, dataUrl: p.dataUrl, prepared: p },
    };
    expect(pendingUploads(form).map((x) => x.sha256)).toEqual([p.sha256]);
  });

  it("dirty tracking: unchanged configured form is clean; first configuration is always saveable", () => {
    expect(isBrandingDirty(configured, formFromBranding(configured))).toBe(false);
    expect(isBrandingDirty({ configured: false, version: 0 }, formFromBranding(null))).toBe(true);
  });

  it("counts characters as code points (Arabic / emoji) with the 500 limit", () => {
    expect(brandingTextLength("شكرا 🙏")).toBe(6);
    expect(brandingTextTooLong("x".repeat(500))).toBe(false);
    expect(brandingTextTooLong("🙏".repeat(501))).toBe(true);
  });

  it("maps save errors to clear messages", () => {
    expect(brandingSaveErrorMessage({ status: 409, code: "version_conflict" }, tr)).toBe(tr.errConflict);
    expect(brandingSaveErrorMessage({ status: 403, code: "FORBIDDEN" }, tr)).toBe(tr.errForbidden);
    expect(brandingSaveErrorMessage({ status: 503, code: "storage_unavailable" }, tr)).toBe(tr.errUnavailable);
    expect(brandingSaveErrorMessage({ status: 400, code: "asset_not_found" }, tr)).toBe(tr.errAsset);
    expect(brandingSaveErrorMessage({ status: 400, code: "invalid_branding", reason: "too_long" }, tr)).toContain("500");
    expect(brandingSaveErrorMessage({ status: 0, code: "network" }, tr)).toBe(tr.errSave);
  });

  it("has the same receipt branding keys in EN, DE, FR and AR", () => {
    const keys = Object.keys(portalEn.business.receiptBranding).sort();
    for (const lang of [portalDe, portalFr, portalAr]) {
      expect(Object.keys(lang.business.receiptBranding).sort()).toEqual(keys);
      for (const v of Object.values(lang.business.receiptBranding)) expect(String(v).length).toBeGreaterThan(0);
    }
  });
});
