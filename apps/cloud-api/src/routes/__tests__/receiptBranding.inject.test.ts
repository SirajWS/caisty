/**
 * RECEIPT.BRANDING.CLOUD.1 — branding routes (mocked owner / device auth and
 * storage) + request validation.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

const mocks = vi.hoisted(() => ({
  requireMerchantOwner: vi.fn(),
  authenticatePosDeviceRequest: vi.fn(),
  loadReceiptBranding: vi.fn(),
  saveReceiptBranding: vi.fn(),
  receiptBrandingStorageAvailable: vi.fn(),
  storeReceiptAssetOnce: vi.fn(),
}));

vi.mock("../../lib/employees/merchantOwnerAuth.js", () => ({
  requireMerchantOwner: mocks.requireMerchantOwner,
}));
vi.mock("../../lib/posDeviceCredentials.js", () => ({
  authenticatePosDeviceRequest: mocks.authenticatePosDeviceRequest,
}));
vi.mock("../../lib/posDeviceAuth.js", () => ({
  formatPosDeviceAuthFailure: (r: { code?: string }) => ({ ok: false, code: r.code ?? "device_auth" }),
}));
vi.mock("../../lib/receiptBranding.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../lib/receiptBranding.js")>();
  return {
    parseReceiptBrandingSave: real.parseReceiptBrandingSave,
    RECEIPT_BRANDING_TEXT_MAX: real.RECEIPT_BRANDING_TEXT_MAX,
    loadReceiptBranding: mocks.loadReceiptBranding,
    saveReceiptBranding: mocks.saveReceiptBranding,
    receiptBrandingStorageAvailable: mocks.receiptBrandingStorageAvailable,
  };
});
vi.mock("../../lib/receiptPresentation.js", async () => {
  const schema = await import("../../lib/receiptPresentationSchema.js");
  return {
    parseReceiptAssetDataUrl: schema.parseReceiptAssetDataUrl,
    storeReceiptAssetOnce: mocks.storeReceiptAssetOnce,
  };
});

import { parseReceiptBrandingSave, RECEIPT_BRANDING_TEXT_MAX } from "../../lib/receiptBranding.js";
import { sha256Hex } from "../../lib/receiptPresentationSchema.js";
import { registerReceiptBrandingRoutes } from "../receipt-branding.js";

const ORG_A = "0a0a0000-0000-4000-8000-00000000000a";
const ORG_B = "0b0b0000-0000-4000-8000-00000000000b";
const owner = {
  actorType: "merchant_owner",
  customerId: "c0000000-0000-4000-8000-000000000001",
  orgId: ORG_A,
  email: null,
  ownership: "organization_owner",
};
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_SHA = sha256Hex(PNG);
const LOGO = "a".repeat(64);
const current = {
  configured: true,
  version: 3,
  logoSha256: LOGO,
  footerImageSha256: null,
  footerNote: "Merci",
  footerPromoText: null,
  updatedAt: "2026-12-08T10:00:00.000Z",
};

async function buildApp() {
  const app = Fastify();
  await registerReceiptBrandingRoutes(app);
  await app.ready();
  return app;
}

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.receiptBrandingStorageAvailable.mockResolvedValue(true);
});

describe("RECEIPT.BRANDING.CLOUD.1 save validation", () => {
  it("accepts references, trims text and treats empty as removal", () => {
    expect(
      parseReceiptBrandingSave({
        expectedVersion: 2,
        logoSha256: LOGO,
        footerImageSha256: null,
        footerNote: "  Merci\r\npour votre visite \u0007",
        footerPromoText: "",
      }),
    ).toEqual({
      ok: true,
      expectedVersion: 2,
      value: { logoSha256: LOGO, footerImageSha256: null, footerNote: "Merci\npour votre visite", footerPromoText: null },
    });
  });

  it.each([
    [{}, "expectedVersion"],
    [{ expectedVersion: -1 }, "expectedVersion"],
    [{ expectedVersion: 1.5 }, "expectedVersion"],
    [{ expectedVersion: 0, logoSha256: "ABC" }, "logoSha256"],
    [{ expectedVersion: 0, footerImageSha256: "z".repeat(64) }, "footerImageSha256"],
    [{ expectedVersion: 0, footerNote: 12 }, "footerNote"],
    [{ expectedVersion: 0, footerPromoText: "x".repeat(RECEIPT_BRANDING_TEXT_MAX + 1) }, "footerPromoText"],
  ])("rejects %j (%s)", (body, field) => {
    expect(parseReceiptBrandingSave(body)).toMatchObject({ ok: false, field });
  });

  it("counts characters, not bytes (Arabic text up to the limit is accepted)", () => {
    const ar = "شكرا".repeat(RECEIPT_BRANDING_TEXT_MAX / 4);
    expect(parseReceiptBrandingSave({ expectedVersion: 0, footerNote: ar }).ok).toBe(true);
  });
});

describe("RECEIPT.BRANDING.CLOUD.1 Portal routes (owner only)", () => {
  it("a non-owner cannot read or change branding and nothing is written", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: false, statusCode: 403, code: "NOT_ORG_OWNER", message: "x" });
    const app = await buildApp();
    const get = await app.inject({ method: "GET", url: "/portal/receipt-branding" });
    const put = await app.inject({ method: "PUT", url: "/portal/receipt-branding", payload: { expectedVersion: 0 } });
    const up = await app.inject({ method: "POST", url: "/portal/receipt-branding/assets", payload: { sha256: PNG_SHA, dataUrl: PNG } });
    expect([get.statusCode, put.statusCode, up.statusCode]).toEqual([403, 403, 403]);
    expect(put.json()).toMatchObject({ code: "NOT_ORG_OWNER" });
    expect(mocks.saveReceiptBranding).not.toHaveBeenCalled();
    expect(mocks.storeReceiptAssetOnce).not.toHaveBeenCalled();
    expect(mocks.loadReceiptBranding).not.toHaveBeenCalled();
  });

  it("saves for the owner's organization only (an orgId in the body is ignored)", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.saveReceiptBranding.mockResolvedValue({ ok: true, branding: { ...current, version: 4 } });
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: "/portal/receipt-branding",
      payload: { orgId: ORG_B, expectedVersion: 3, logoSha256: LOGO, footerNote: "Merci" },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.saveReceiptBranding).toHaveBeenCalledWith({
      orgId: ORG_A,
      customerId: owner.customerId,
      expectedVersion: 3,
      value: { logoSha256: LOGO, footerImageSha256: null, footerNote: "Merci", footerPromoText: null },
    });
  });

  it("a stale save gets 409 with the current version (never overwrites)", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.saveReceiptBranding.mockResolvedValue({ ok: false, code: "version_conflict", current });
    const app = await buildApp();
    const res = await app.inject({ method: "PUT", url: "/portal/receipt-branding", payload: { expectedVersion: 2 } });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ ok: false, code: "version_conflict", current });
  });

  it("an image that is not an asset of the organization is refused (400)", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.saveReceiptBranding.mockResolvedValue({ ok: false, code: "asset_not_found", missing: [LOGO] });
    const app = await buildApp();
    const res = await app.inject({ method: "PUT", url: "/portal/receipt-branding", payload: { expectedVersion: 0, logoSha256: LOGO } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "asset_not_found" });
  });

  it("invalid body → 400 with the field; before migration 050 → 503", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    const app = await buildApp();
    const bad = await app.inject({ method: "PUT", url: "/portal/receipt-branding", payload: { expectedVersion: "1" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ code: "invalid_branding", field: "expectedVersion" });
    mocks.saveReceiptBranding.mockResolvedValue({ ok: false, code: "unavailable" });
    const unavailable = await app.inject({ method: "PUT", url: "/portal/receipt-branding", payload: { expectedVersion: 0 } });
    expect(unavailable.statusCode).toBe(503);
    mocks.loadReceiptBranding.mockResolvedValue(null);
    expect((await app.inject({ method: "GET", url: "/portal/receipt-branding" })).statusCode).toBe(503);
  });

  it("image upload: canonical PNG stored for the owner's organization; invalid / unsupported refused", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.storeReceiptAssetOnce.mockResolvedValue("stored");
    const app = await buildApp();
    const ok = await app.inject({ method: "POST", url: "/portal/receipt-branding/assets", payload: { sha256: PNG_SHA, dataUrl: PNG } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, status: "stored", sha256: PNG_SHA, mimeType: "image/png" });
    expect(mocks.storeReceiptAssetOnce.mock.calls[0][0]).toMatchObject({ orgId: ORG_A, deviceId: null });
    const svg = "data:image/svg+xml;base64,PHN2Zy8+";
    const bad = await app.inject({ method: "POST", url: "/portal/receipt-branding/assets", payload: { sha256: sha256Hex(svg), dataUrl: svg } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ code: "invalid_asset" });
    const mismatch = await app.inject({ method: "POST", url: "/portal/receipt-branding/assets", payload: { sha256: LOGO, dataUrl: PNG } });
    expect(mismatch.json()).toMatchObject({ code: "invalid_asset", reason: "sha256_mismatch" });
    expect(mocks.storeReceiptAssetOnce).toHaveBeenCalledTimes(1);
  });
});

describe("RECEIPT.BRANDING.CLOUD.1 POS read", () => {
  it("returns the device organization's branding; no credentials → refused", async () => {
    mocks.authenticatePosDeviceRequest.mockResolvedValueOnce({ ok: false, statusCode: 401, code: "device_auth" });
    mocks.authenticatePosDeviceRequest.mockResolvedValueOnce({ ok: true, context: { orgId: ORG_B, deviceId: "d" } });
    mocks.loadReceiptBranding.mockResolvedValue({ configured: false, version: 0 });
    const app = await buildApp();
    expect((await app.inject({ method: "GET", url: "/pos/receipt-branding" })).statusCode).toBe(401);
    const res = await app.inject({ method: "GET", url: "/pos/receipt-branding" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toEqual({ ok: true, branding: { configured: false, version: 0 } });
    expect(mocks.loadReceiptBranding).toHaveBeenCalledWith(ORG_B);
  });
});
