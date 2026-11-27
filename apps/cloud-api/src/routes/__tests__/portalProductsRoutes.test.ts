import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const CUSTOMER_A = "22222222-2222-2222-2222-222222222222";
const PROD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mocks = vi.hoisted(() => ({
  listCatalogCategories: vi.fn(),
  createCatalogCategory: vi.fn(),
  updateCatalogCategory: vi.fn(),
  listCatalogProducts: vi.fn(),
  getCatalogProduct: vi.fn(),
  createCatalogProduct: vi.fn(),
  updateCatalogProduct: vi.fn(),
  setCatalogProductStatus: vi.fn(),
  deleteCatalogProduct: vi.fn(),
  verifyPortalToken: vi.fn(),
}));

vi.mock("../../lib/catalogProductService.js", () => ({
  listCatalogCategories: mocks.listCatalogCategories,
  createCatalogCategory: mocks.createCatalogCategory,
  updateCatalogCategory: mocks.updateCatalogCategory,
  listCatalogProducts: mocks.listCatalogProducts,
  getCatalogProduct: mocks.getCatalogProduct,
  createCatalogProduct: mocks.createCatalogProduct,
  updateCatalogProduct: mocks.updateCatalogProduct,
  setCatalogProductStatus: mocks.setCatalogProductStatus,
  deleteCatalogProduct: mocks.deleteCatalogProduct,
}));

vi.mock("../../lib/portalJwt.js", () => ({
  verifyPortalToken: mocks.verifyPortalToken,
}));

import { registerPortalProductRoutes } from "../portal-products.js";

function authHeader() {
  return { authorization: "Bearer test-token" };
}

const sampleProduct = {
  id: PROD_A,
  orgId: ORG_A,
  name: "Coffee",
  description: null,
  priceCents: 350,
  currency: "EUR",
  category: { id: CAT_A, name: "Drinks" },
  imageUrl: null,
  status: "active",
  active: true,
  taxRateBps: 1900,
  baseUnit: "piece",
  saleUnitLabel: "Stück",
  createdAt: "2026-11-27T00:00:00.000Z",
  updatedAt: "2026-11-27T00:00:00.000Z",
};

describe("portal product routes", () => {
  const app = Fastify();

  beforeAll(async () => {
    await registerPortalProductRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyPortalToken.mockReturnValue({
      customerId: CUSTOMER_A,
      orgId: ORG_A,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("requires portal auth for list", async () => {
    const res = await app.inject({ method: "GET", url: "/portal/products" });
    expect(res.statusCode).toBe(401);
    expect(mocks.listCatalogProducts).not.toHaveBeenCalled();
  });

  it("lists products for the authenticated organization", async () => {
    mocks.listCatalogProducts.mockResolvedValueOnce({
      ok: true,
      data: [sampleProduct],
    });
    const res = await app.inject({
      method: "GET",
      url: "/portal/products",
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.listCatalogProducts).toHaveBeenCalledWith(
      { customerId: CUSTOMER_A, orgId: ORG_A },
      { status: undefined },
    );
    expect(res.json().products[0].id).toBe(PROD_A);
  });

  it("creates a product", async () => {
    mocks.createCatalogProduct.mockResolvedValueOnce({
      ok: true,
      data: sampleProduct,
    });
    const res = await app.inject({
      method: "POST",
      url: "/portal/products",
      headers: { ...authHeader(), "content-type": "application/json" },
      payload: {
        name: "Coffee",
        priceCents: 350,
        categoryId: CAT_A,
      },
    });
    expect(res.statusCode).toBe(201);
    expect(mocks.createCatalogProduct).toHaveBeenCalledWith(
      { customerId: CUSTOMER_A, orgId: ORG_A },
      expect.objectContaining({ name: "Coffee", priceCents: 350 }),
    );
  });

  it("rejects client orgId on create", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/portal/products",
      headers: { ...authHeader(), "content-type": "application/json" },
      payload: { orgId: ORG_B, name: "Coffee", priceCents: 350, categoryId: CAT_A },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.createCatalogProduct).not.toHaveBeenCalled();
  });

  it("returns 404 for a product outside the organization", async () => {
    mocks.getCatalogProduct.mockResolvedValueOnce({
      ok: false,
      code: "PRODUCT_NOT_FOUND",
      message: "Product not found.",
    });
    const res = await app.inject({
      method: "GET",
      url: `/portal/products/${PROD_A}`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(404);
  });

  it("updates a product", async () => {
    mocks.updateCatalogProduct.mockResolvedValueOnce({
      ok: true,
      data: { ...sampleProduct, name: "Espresso" },
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/portal/products/${PROD_A}`,
      headers: { ...authHeader(), "content-type": "application/json" },
      payload: { name: "Espresso" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().product.name).toBe("Espresso");
  });

  it("deactivates a product", async () => {
    mocks.setCatalogProductStatus.mockResolvedValueOnce({
      ok: true,
      data: { ...sampleProduct, status: "inactive", active: false },
    });
    const res = await app.inject({
      method: "POST",
      url: `/portal/products/${PROD_A}/deactivate`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.setCatalogProductStatus).toHaveBeenCalledWith(
      { customerId: CUSTOMER_A, orgId: ORG_A },
      PROD_A,
      "inactive",
    );
  });

  it("activates a product", async () => {
    mocks.setCatalogProductStatus.mockResolvedValueOnce({
      ok: true,
      data: sampleProduct,
    });
    const res = await app.inject({
      method: "POST",
      url: `/portal/products/${PROD_A}/activate`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.setCatalogProductStatus).toHaveBeenCalledWith(
      { customerId: CUSTOMER_A, orgId: ORG_A },
      PROD_A,
      "active",
    );
  });

  it("rejects unauthenticated deletion", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `/portal/products/${PROD_A}`,
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.deleteCatalogProduct).not.toHaveBeenCalled();
  });

  it("deletes a product for the authenticated organization", async () => {
    mocks.deleteCatalogProduct.mockResolvedValueOnce({
      ok: true,
      data: {
        id: PROD_A,
        deleted: true,
        deletedAt: "2026-11-27T08:00:00.000Z",
      },
    });
    const res = await app.inject({
      method: "DELETE",
      url: `/portal/products/${PROD_A}`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: true,
      deleted: true,
      product: { id: PROD_A, deleted: true },
    });
    expect(mocks.deleteCatalogProduct).toHaveBeenCalledWith(
      { customerId: CUSTOMER_A, orgId: ORG_A },
      PROD_A,
    );
  });

  it("patches availability without requiring a full product snapshot", async () => {
    mocks.updateCatalogProduct.mockResolvedValueOnce({
      ok: true,
      data: {
        ...sampleProduct,
        availabilityMode: "selected_devices",
        assignedDeviceIds: ["33333333-3333-3333-3333-333333333333"],
      },
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/portal/products/${PROD_A}`,
      headers: { ...authHeader(), "content-type": "application/json" },
      payload: {
        availabilityMode: "selected_devices",
        assignedDeviceIds: ["33333333-3333-3333-3333-333333333333"],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.updateCatalogProduct).toHaveBeenCalledWith(
      { customerId: CUSTOMER_A, orgId: ORG_A },
      PROD_A,
      {
        availabilityMode: "selected_devices",
        assignedDeviceIds: ["33333333-3333-3333-3333-333333333333"],
      },
    );
  });

  it("returns 409 when a deleted product cannot be edited", async () => {
    mocks.updateCatalogProduct.mockResolvedValueOnce({
      ok: false,
      code: "PRODUCT_DELETED",
      message: "Product has been deleted.",
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/portal/products/${PROD_A}`,
      headers: { ...authHeader(), "content-type": "application/json" },
      payload: { name: "Espresso" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("PRODUCT_DELETED");
  });

  it("creates a category", async () => {
    mocks.createCatalogCategory.mockResolvedValueOnce({
      ok: true,
      data: {
        id: CAT_A,
        orgId: ORG_A,
        name: "Drinks",
        createdAt: sampleProduct.createdAt,
        updatedAt: sampleProduct.updatedAt,
      },
    });
    const res = await app.inject({
      method: "POST",
      url: "/portal/product-categories",
      headers: { ...authHeader(), "content-type": "application/json" },
      payload: { name: "Drinks" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().category.name).toBe("Drinks");
  });
});
