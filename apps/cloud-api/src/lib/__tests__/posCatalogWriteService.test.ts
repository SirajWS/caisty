import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockInsert: vi.fn(),
  findOrCreateCatalogCategory: vi.fn(),
  createCatalogProduct: vi.fn(),
  updateCatalogProduct: vi.fn(),
  getCatalogProduct: vi.fn(),
  assignCreatedProductToSourceDevice: vi.fn(),
  stripAvailabilityWriteFields: vi.fn((input: Record<string, unknown>) => input),
}));

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.mockSelect,
    insert: mocks.mockInsert,
  },
}));

vi.mock("../catalogProductService.js", () => ({
  findOrCreateCatalogCategory: mocks.findOrCreateCatalogCategory,
  createCatalogProduct: mocks.createCatalogProduct,
  updateCatalogProduct: mocks.updateCatalogProduct,
  getCatalogProduct: mocks.getCatalogProduct,
}));

vi.mock("../catalogAvailability.js", () => ({
  assignCreatedProductToSourceDevice: mocks.assignCreatedProductToSourceDevice,
  stripAvailabilityWriteFields: mocks.stripAvailabilityWriteFields,
}));

import {
  linkPosCatalogProduct,
  updateMappedPosCatalogProduct,
  upsertPosCatalogProduct,
} from "../posCatalogWriteService.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const PROD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const ctxA = {
  orgId: ORG_A,
  customerId: "cust-a",
  deviceId: DEVICE_A,
  licenseId: "44444444-4444-4444-4444-444444444444",
};

const product = {
  id: PROD_A,
  orgId: ORG_A,
  name: "Isolated Test Tea",
  priceCents: 3500,
  currency: "TND",
  category: { id: CAT_A, name: "Drinks" },
  updatedAt: "2026-11-27T00:00:00.000Z",
};

function selectRows(rows: unknown[]) {
  mocks.mockSelect.mockReturnValue({
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  });
}

describe("posCatalogWriteService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findOrCreateCatalogCategory.mockResolvedValue({
      ok: true,
      data: { id: CAT_A, name: "Drinks" },
    });
    mocks.assignCreatedProductToSourceDevice.mockResolvedValue({ ok: true });
    mocks.stripAvailabilityWriteFields.mockImplementation(
      (input: Record<string, unknown>) => input,
    );
  });

  it("creates a product and remembers the org/device/local source identity", async () => {
    selectRows([]);
    mocks.createCatalogProduct.mockResolvedValueOnce({ ok: true, data: product });
    mocks.mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([
          {
            orgId: ORG_A,
            deviceId: DEVICE_A,
            localProductId: "p_tea",
            productId: PROD_A,
          },
        ]),
      }),
    });

    const result = await upsertPosCatalogProduct(ctxA, {
      sourceLocalProductId: "p_tea",
      name: "Isolated Test Tea",
      priceCents: 3500,
      currency: "TND",
      categoryName: "Drinks",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.id).toBe(PROD_A);
    expect(result.data.source).toEqual({
      deviceId: DEVICE_A,
      localProductId: "p_tea",
    });
    expect(mocks.createCatalogProduct).toHaveBeenCalledTimes(1);
    expect(mocks.assignCreatedProductToSourceDevice).toHaveBeenCalledWith(
      ORG_A,
      PROD_A,
      DEVICE_A,
    );
  });

  it("strips POS availability fields so ordinary POS edits cannot reset assignments", async () => {
    selectRows([
      {
        orgId: ORG_A,
        deviceId: DEVICE_A,
        localProductId: "p_tea",
        productId: PROD_A,
      },
    ]);
    mocks.getCatalogProduct.mockResolvedValue({ ok: true, data: product });
    mocks.updateCatalogProduct.mockResolvedValue({ ok: true, data: product });
    mocks.stripAvailabilityWriteFields.mockImplementation((input: Record<string, unknown>) => {
      const { availabilityMode: _m, assignedDeviceIds: _a, deviceIds: _d, ...rest } = input;
      return rest;
    });

    const result = await upsertPosCatalogProduct(ctxA, {
      sourceLocalProductId: "p_tea",
      name: "Isolated Test Tea",
      availabilityMode: "all_devices",
      assignedDeviceIds: [],
      categoryName: "Drinks",
    });
    expect(result.ok).toBe(true);
    const payload = mocks.updateCatalogProduct.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(payload).not.toHaveProperty("availabilityMode");
    expect(payload).not.toHaveProperty("assignedDeviceIds");
  });

  it("retries a lost create by updating the remembered source instead of duplicating", async () => {
    selectRows([
      {
        orgId: ORG_A,
        deviceId: DEVICE_A,
        localProductId: "p_tea",
        productId: PROD_A,
      },
    ]);
    mocks.getCatalogProduct.mockResolvedValue({ ok: true, data: product });
    mocks.updateCatalogProduct.mockResolvedValue({
      ok: true,
      data: { ...product, priceCents: 4000 },
    });

    const first = await upsertPosCatalogProduct(ctxA, {
      sourceLocalProductId: "p_tea",
      name: "Isolated Test Tea",
      priceCents: 4000,
      currency: "TND",
      categoryName: "Drinks",
    });
    const second = await upsertPosCatalogProduct(ctxA, {
      sourceLocalProductId: "p_tea",
      name: "Isolated Test Tea",
      priceCents: 4000,
      currency: "TND",
      categoryName: "Drinks",
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(mocks.createCatalogProduct).not.toHaveBeenCalled();
    expect(mocks.updateCatalogProduct).toHaveBeenCalledTimes(2);
  });

  it("rejects a stale mapped update", async () => {
    mocks.getCatalogProduct.mockResolvedValue({ ok: true, data: product });
    const result = await updateMappedPosCatalogProduct(ctxA, PROD_A, {
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
      priceCents: 2500,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("STALE_UPDATE");
    expect(mocks.updateCatalogProduct).not.toHaveBeenCalled();
  });

  it("does not restore a deleted product through a stale mapped update", async () => {
    mocks.getCatalogProduct.mockResolvedValue({
      ok: false,
      code: "PRODUCT_DELETED",
      message: "Product has been deleted.",
    });
    const result = await updateMappedPosCatalogProduct(ctxA, PROD_A, {
      expectedUpdatedAt: "2026-11-27T00:00:00.000Z",
      priceCents: 2500,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PRODUCT_DELETED");
    expect(mocks.updateCatalogProduct).not.toHaveBeenCalled();
  });

  it("does not recreate a deleted product from a stale source identity", async () => {
    selectRows([
      {
        orgId: ORG_A,
        deviceId: DEVICE_A,
        localProductId: "p_tea",
        productId: PROD_A,
      },
    ]);
    mocks.getCatalogProduct.mockResolvedValue({
      ok: false,
      code: "PRODUCT_DELETED",
      message: "Product has been deleted.",
    });
    const result = await upsertPosCatalogProduct(ctxA, {
      sourceLocalProductId: "p_tea",
      name: "Isolated Test Tea",
      categoryName: "Drinks",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PRODUCT_DELETED");
    expect(mocks.createCatalogProduct).not.toHaveBeenCalled();
    expect(mocks.updateCatalogProduct).not.toHaveBeenCalled();
  });

  it("does not link a product from another organization", async () => {
    mocks.getCatalogProduct.mockResolvedValue({
      ok: false,
      code: "PRODUCT_NOT_FOUND",
      message: "Product not found.",
    });
    const result = await linkPosCatalogProduct(
      { ...ctxA, orgId: ORG_B },
      { sourceLocalProductId: "p_tea", cloudProductId: PROD_A },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PRODUCT_NOT_FOUND");
    expect(mocks.mockInsert).not.toHaveBeenCalled();
  });
});
