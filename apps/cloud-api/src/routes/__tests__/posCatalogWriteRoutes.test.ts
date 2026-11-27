import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "44444444-4444-4444-4444-444444444444";
const PROD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  upsertPosCatalogProduct: vi.fn(),
  updateMappedPosCatalogProduct: vi.fn(),
  linkPosCatalogProduct: vi.fn(),
  storePosCatalogImage: vi.fn(),
  assertCatalogGrantAccount: vi.fn(),
}));

vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

vi.mock("../../lib/posCatalogWriteService.js", () => ({
  upsertPosCatalogProduct: mocks.upsertPosCatalogProduct,
  updateMappedPosCatalogProduct: mocks.updateMappedPosCatalogProduct,
  linkPosCatalogProduct: mocks.linkPosCatalogProduct,
}));

vi.mock("../../lib/catalogImageService.js", () => ({
  storePosCatalogImage: mocks.storePosCatalogImage,
}));

vi.mock("../../lib/posCatalogGrantService.js", () => ({
  assertCatalogGrantAccount: mocks.assertCatalogGrantAccount,
  issuePosCatalogGrant: vi.fn(),
}));

import { signCatalogGrant } from "../../lib/catalogGrant.js";
import { registerPosCatalogWriteRoutes } from "../pos-catalog-write.js";

function authOk(overrides = {}) {
  return {
    ok: true as const,
    context: {
      orgId: ORG_A,
      customerId: null,
      deviceId: DEVICE_A,
      licenseId: "44444444-4444-4444-4444-444444444444",
      ...overrides,
    },
  };
}

function grant(overrides = {}) {
  return signCatalogGrant({
    customerId: CUSTOMER,
    orgId: ORG_A,
    deviceId: DEVICE_A,
    ...overrides,
  }).token;
}

describe("POS catalog write routes", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosCatalogWriteRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticatePosDevice.mockResolvedValue(authOk());
    mocks.assertCatalogGrantAccount.mockResolvedValue({ ok: true });
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects device credentials without a catalog grant", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      payload: { deviceId: DEVICE_A, licenseKey: "KEY", name: "Cola" },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("GRANT_MISSING");
    expect(mocks.upsertPosCatalogProduct).not.toHaveBeenCalled();
  });

  it("rejects catalogWrite: true without a catalog grant", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      payload: {
        catalogWrite: true,
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        sourceLocalProductId: "p_cola",
        name: "Cola",
      },
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.upsertPosCatalogProduct).not.toHaveBeenCalled();
  });

  it("rejects unauthorized devices even with a grant", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      headers: { authorization: `Bearer ${grant()}` },
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "BAD",
        sourceLocalProductId: "p_cola",
        name: "Cola",
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.upsertPosCatalogProduct).not.toHaveBeenCalled();
  });

  it("upserts when device auth and catalog grant match", async () => {
    mocks.upsertPosCatalogProduct.mockResolvedValueOnce({
      ok: true,
      data: {
        id: PROD_A,
        name: "Cola",
        source: { deviceId: DEVICE_A, localProductId: "p_cola" },
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      headers: { authorization: `Bearer ${grant()}` },
      payload: {
        catalogWrite: true,
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        orgId: ORG_B,
        sourceLocalProductId: "p_cola",
        name: "Cola",
        priceCents: 2000,
        categoryName: "Drinks",
        currency: "TND",
      },
    });
    expect(res.statusCode).toBe(201);
    expect(mocks.upsertPosCatalogProduct).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG_A, deviceId: DEVICE_A }),
      expect.objectContaining({ sourceLocalProductId: "p_cola" }),
    );
  });

  it("rejects a grant issued for another organization", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      headers: { authorization: `Bearer ${grant({ orgId: ORG_B })}` },
      payload: { deviceId: DEVICE_A, licenseKey: "KEY", name: "Cola" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("GRANT_WRONG_ORG");
    expect(mocks.upsertPosCatalogProduct).not.toHaveBeenCalled();
  });

  it("rejects a grant issued for another device", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      headers: { authorization: `Bearer ${grant({ deviceId: DEVICE_B })}` },
      payload: { deviceId: DEVICE_A, licenseKey: "KEY", name: "Cola" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("GRANT_WRONG_DEVICE");
  });

  it("rejects unauthorized image uploads and price updates", async () => {
    const image = await app.inject({
      method: "POST",
      url: "/pos/catalog/images",
      payload: { deviceId: DEVICE_A, licenseKey: "KEY", dataUrl: "data:image/png;base64,xx" },
    });
    expect(image.statusCode).toBe(401);
    expect(mocks.storePosCatalogImage).not.toHaveBeenCalled();

    const price = await app.inject({
      method: "POST",
      url: `/pos/catalog/products/${PROD_A}`,
      payload: { deviceId: DEVICE_A, licenseKey: "KEY", priceCents: 2500, taxRateBps: 1900 },
    });
    expect(price.statusCode).toBe(401);
    expect(mocks.updateMappedPosCatalogProduct).not.toHaveBeenCalled();
  });

  it("returns stale update conflicts when authorized", async () => {
    mocks.updateMappedPosCatalogProduct.mockResolvedValueOnce({
      ok: false,
      code: "STALE_UPDATE",
      message: "Cloud catalog was updated more recently. Refresh and retry.",
      field: "expectedUpdatedAt",
    });
    const res = await app.inject({
      method: "POST",
      url: `/pos/catalog/products/${PROD_A}`,
      headers: { authorization: `Bearer ${grant()}` },
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
        priceCents: 2500,
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("STALE_UPDATE");
  });

  it("rejects a still-valid grant when the portal account is no longer eligible", async () => {
    mocks.assertCatalogGrantAccount.mockResolvedValueOnce({
      ok: false,
      code: "GRANT_INSUFFICIENT",
      message: "Portal account is not permitted to manage the catalog.",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      headers: { authorization: `Bearer ${grant()}` },
      payload: { deviceId: DEVICE_A, licenseKey: "KEY", name: "Cola" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("GRANT_INSUFFICIENT");
    expect(mocks.upsertPosCatalogProduct).not.toHaveBeenCalled();
  });

  it("does not accept a catalog grant placed only in the JSON body", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/pos/catalog/products",
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        catalogGrant: grant(),
        name: "Cola",
      },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("GRANT_MISSING");
    expect(mocks.upsertPosCatalogProduct).not.toHaveBeenCalled();
  });
});
