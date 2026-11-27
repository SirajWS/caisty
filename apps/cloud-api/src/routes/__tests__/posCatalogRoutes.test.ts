import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "55555555-5555-5555-5555-555555555555";
const LICENSE_ID = "44444444-4444-4444-4444-444444444444";
const PROD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  getPosCatalogForOrg: vi.fn(),
}));

vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

vi.mock("../../lib/catalogProductService.js", () => ({
  getPosCatalogForOrg: mocks.getPosCatalogForOrg,
}));

import { registerPosCatalogRoutes } from "../pos-catalog.js";

const sampleProduct = {
  id: PROD_A,
  name: "Mint Tea",
  description: null,
  priceCents: 3500,
  currency: "TND",
  category: { id: CAT_A, name: "Cloud Test Drinks" },
  imageUrl: "https://cdn.example/mint.png",
  status: "inactive" as const,
  active: false,
  taxRateBps: 1900,
  baseUnit: "piece",
  saleUnitLabel: "Stück",
  updatedAt: "2026-11-27T00:00:00.000Z",
};

function authOk(orgId: string, deviceId: string) {
  return {
    ok: true as const,
    context: {
      orgId,
      customerId: null,
      deviceId,
      licenseId: LICENSE_ID,
    },
  };
}

describe("GET /pos/catalog", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosCatalogRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns the authenticated device organization catalog", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce(authOk(ORG_A, DEVICE_A));
    mocks.getPosCatalogForOrg.mockResolvedValueOnce({
      ok: true,
      data: {
        orgId: ORG_A,
        currency: "TND",
        currencyPrecision: 3,
        complete: true,
        products: [sampleProduct],
      },
    });

    const res = await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE_A}&licenseKey=TEST-KEY`,
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.complete).toBe(true);
    expect(body.orgId).toBe(ORG_A);
    expect(body.currency).toBe("TND");
    expect(body.currencyPrecision).toBe(3);
    expect(body.products[0].id).toBe(PROD_A);
    expect(body.products[0].priceCents).toBe(3500);
    expect(body.products[0].active).toBe(false);
    expect(mocks.getPosCatalogForOrg).toHaveBeenCalledWith(ORG_A, DEVICE_A);
  });

  it("ignores client-supplied orgId and uses device context", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce(authOk(ORG_A, DEVICE_A));
    mocks.getPosCatalogForOrg.mockResolvedValueOnce({
      ok: true,
      data: {
        orgId: ORG_A,
        currency: "EUR",
        currencyPrecision: 2,
        complete: true,
        products: [],
      },
    });

    const res = await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE_A}&licenseKey=TEST-KEY&orgId=${ORG_B}`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().orgId).toBe(ORG_A);
    expect(mocks.getPosCatalogForOrg).toHaveBeenCalledWith(ORG_A, DEVICE_A);
    expect(mocks.getPosCatalogForOrg).not.toHaveBeenCalledWith(ORG_B);
  });

  it("rejects missing credentials", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce({
      ok: false,
      error: "invalid_request",
      statusCode: 400,
    });

    const res = await app.inject({
      method: "GET",
      url: "/pos/catalog",
    });

    expect(res.statusCode).toBe(400);
    expect(mocks.getPosCatalogForOrg).not.toHaveBeenCalled();
  });

  it("rejects unauthorized devices", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });

    const res = await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE_A}&licenseKey=BAD`,
    });

    expect(res.statusCode).toBe(403);
    expect(mocks.getPosCatalogForOrg).not.toHaveBeenCalled();
  });

  it("rejects blocked devices according to license policy", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce({
      ok: false,
      code: "DEVICE_BLOCKED",
      message: "Device is blocked.",
      statusCode: 403,
    });

    const res = await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE_A}&licenseKey=TEST-KEY`,
    });

    expect(res.statusCode).toBe(403);
    expect(res.json().ok).toBe(false);
    expect(mocks.getPosCatalogForOrg).not.toHaveBeenCalled();
  });

  it("isolates catalogs between organizations", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce(authOk(ORG_B, DEVICE_B));
    mocks.getPosCatalogForOrg.mockResolvedValueOnce({
      ok: true,
      data: {
        orgId: ORG_B,
        currency: "EUR",
        currencyPrecision: 2,
        complete: true,
        products: [],
      },
    });

    const res = await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE_B}&licenseKey=OTHER-KEY`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().orgId).toBe(ORG_B);
    expect(mocks.getPosCatalogForOrg).toHaveBeenCalledWith(ORG_B, DEVICE_B);
  });

  it("returns EUR precision for an empty catalog", async () => {
    mocks.authenticatePosDevice.mockResolvedValueOnce(authOk(ORG_A, DEVICE_A));
    mocks.getPosCatalogForOrg.mockResolvedValueOnce({
      ok: true,
      data: {
        orgId: ORG_A,
        currency: "EUR",
        currencyPrecision: 2,
        complete: true,
        products: [],
      },
    });

    const res = await app.inject({
      method: "GET",
      url: `/pos/catalog?deviceId=${DEVICE_A}&licenseKey=TEST-KEY`,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().products).toEqual([]);
    expect(res.json().currencyPrecision).toBe(2);
    expect(res.json().complete).toBe(true);
  });

  it("does not register financial POS sync handlers on the catalog router", async () => {
    const batch = await app.inject({
      method: "POST",
      url: "/pos/sync/batch",
      payload: {},
    });
    expect(batch.statusCode).toBe(404);
    expect(String(batch.body)).toContain("Route POST:/pos/sync/batch");
  });
});
