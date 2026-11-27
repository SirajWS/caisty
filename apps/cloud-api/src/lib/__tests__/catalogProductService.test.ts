import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const mockSelect = vi.fn();
  const mockInsert = vi.fn();
  const mockUpdate = vi.fn();
  return { mockSelect, mockInsert, mockUpdate };
});

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.mockSelect,
    insert: mocks.mockInsert,
    update: mocks.mockUpdate,
    delete: vi.fn(),
    transaction: async (fn: (tx: {
      select: typeof mocks.mockSelect;
      insert: typeof mocks.mockInsert;
      update: typeof mocks.mockUpdate;
      delete: ReturnType<typeof vi.fn>;
    }) => unknown) =>
      fn({
        select: mocks.mockSelect,
        insert: mocks.mockInsert,
        update: mocks.mockUpdate,
        delete: vi.fn(),
      }),
  },
}));

import {
  catalogWritesFinancialTables,
  createCatalogProduct,
  getCatalogProduct,
  getPosCatalogForOrg,
  listCatalogProducts,
  deleteCatalogProduct,
  setCatalogProductStatus,
  updateCatalogProduct,
} from "../catalogProductService.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const CAT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PROD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const actorA = { customerId: "cust-a", orgId: ORG_A };

function chainSelect(rows: unknown[]) {
  const chain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockResolvedValue(rows),
    limit: vi.fn().mockResolvedValue(rows),
  };
  mocks.mockSelect.mockReturnValue(chain);
  return chain;
}

function chainInsert(row: unknown) {
  const returning = vi.fn().mockResolvedValue([row]);
  mocks.mockInsert.mockReturnValue({
    values: vi.fn().mockReturnValue({ returning }),
  });
  return returning;
}

function chainUpdate(row: unknown) {
  const returning = vi.fn().mockResolvedValue([row]);
  mocks.mockUpdate.mockReturnValue({
    set: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({ returning }),
    }),
  });
  return returning;
}

const productRow = {
  id: PROD_A,
  orgId: ORG_A,
  categoryId: CAT_A,
  name: "Coffee",
  description: null,
  priceCents: 350,
  currency: "EUR",
  imageUrl: null,
  status: "active",
  taxRateBps: 1900,
  baseUnit: "piece",
  saleUnitLabel: "Stück",
  createdAt: new Date("2026-11-27T00:00:00.000Z"),
  updatedAt: new Date("2026-11-27T00:00:00.000Z"),
};

describe("catalogProductService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("never writes financial POS tables", () => {
    expect(catalogWritesFinancialTables()).toBe(false);
  });

  it("creates a product using organization currency", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([
          { id: CAT_A, orgId: ORG_A, name: "Drinks" },
        ]),
      });
    chainInsert(productRow);

    const result = await createCatalogProduct(actorA, {
      name: "Coffee",
      priceCents: 350,
      categoryId: CAT_A,
      taxRateBps: 1900,
      baseUnit: "piece",
      saleUnitLabel: "Stück",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.priceCents).toBe(350);
    expect(result.data.currency).toBe("EUR");
    expect(result.data.category.name).toBe("Drinks");
    expect(result.data.active).toBe(true);
    expect(result.data.availabilityMode).toBe("all_devices");
    expect(result.data.assignedDeviceIds).toEqual([]);
    expect(mocks.mockInsert).toHaveBeenCalled();
  });

  it("rejects TND payload when organization currency is EUR", async () => {
    mocks.mockSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
    });

    const result = await createCatalogProduct(actorA, {
      name: "Coffee",
      priceCents: 1250,
      currency: "TND",
      categoryId: CAT_A,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("currency_mismatch");
    expect(mocks.mockInsert).not.toHaveBeenCalled();
  });

  it("accepts TND millimes when organization currency is TND", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "TND" }]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([
          { id: CAT_A, orgId: ORG_A, name: "Drinks" },
        ]),
      });
    chainInsert({ ...productRow, priceCents: 1250, currency: "TND" });

    const result = await createCatalogProduct(actorA, {
      name: "Coffee",
      priceCents: 1250,
      currency: "TND",
      categoryId: CAT_A,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.currency).toBe("TND");
    expect(result.data.priceCents).toBe(1250);
  });

  it("rejects a category that belongs to another organization", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([]),
      });

    const result = await createCatalogProduct(actorA, {
      name: "Coffee",
      priceCents: 350,
      categoryId: CAT_A,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("CATEGORY_NOT_FOUND");
  });

  it("lists only the authenticated organization products", async () => {
    const chain = chainSelect([
      { product: productRow, categoryName: "Drinks" },
    ]);

    const result = await listCatalogProducts(actorA);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.orgId).toBe(ORG_A);
    expect(chain.where).toHaveBeenCalled();
  });

  it("does not return a product from another organization", async () => {
    chainSelect([]);
    const result = await getCatalogProduct(
      { customerId: "cust-b", orgId: ORG_B },
      PROD_A,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PRODUCT_NOT_FOUND");
  });

  it("updates price without touching historical sale tables", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([
          { product: productRow, categoryName: "Drinks" },
        ]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
      });
    chainUpdate({ ...productRow, priceCents: 400 });

    const result = await updateCatalogProduct(actorA, PROD_A, { priceCents: 400 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.priceCents).toBe(400);
    expect(catalogWritesFinancialTables()).toBe(false);
  });

  it("deactivates a product instead of deleting it", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([
          { product: productRow, categoryName: "Drinks" },
        ]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
      });
    chainUpdate({ ...productRow, status: "inactive" });

    const result = await setCatalogProductStatus(actorA, PROD_A, "inactive");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.status).toBe("inactive");
    expect(result.data.active).toBe(false);
  });

  it("rejects a stale expectedUpdatedAt without changing the product", async () => {
    mocks.mockSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([
        { product: productRow, categoryName: "Drinks" },
      ]),
    });
    const result = await updateCatalogProduct(actorA, PROD_A, {
      expectedUpdatedAt: "2000-01-01T00:00:00.000Z",
      availabilityMode: "selected_devices",
      assignedDeviceIds: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("STALE_UPDATE");
    expect(mocks.mockUpdate).not.toHaveBeenCalled();
  });

  it("does not apply a concurrent update after the product was deleted", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([
          { product: productRow, categoryName: "Drinks" },
        ]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
      });
    mocks.mockUpdate.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([]),
        }),
      }),
    });
    mocks.mockSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([
        {
          product: { ...productRow, deletedAt: new Date("2026-11-27T08:00:00.000Z") },
          categoryName: "Drinks",
        },
      ]),
    });

    const result = await updateCatalogProduct(actorA, PROD_A, { name: "Espresso" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PRODUCT_DELETED");
  });

  it("rejects ordinary edits of a deleted product", async () => {
    mocks.mockSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([
        {
          product: { ...productRow, deletedAt: new Date("2026-11-27T08:00:00.000Z") },
          categoryName: "Drinks",
        },
      ]),
    });
    const result = await updateCatalogProduct(actorA, PROD_A, { name: "Espresso" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("PRODUCT_DELETED");
    expect(mocks.mockUpdate).not.toHaveBeenCalled();
  });

  it("logically deletes a product without writing financial tables", async () => {
    mocks.mockSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{ id: PROD_A, deletedAt: null }]),
    });
    chainUpdate({ id: PROD_A, deletedAt: new Date("2026-11-27T08:00:00.000Z") });

    const result = await deleteCatalogProduct(actorA, PROD_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.deleted).toBe(true);
    expect(result.data.id).toBe(PROD_A);
    expect(catalogWritesFinancialTables()).toBe(false);
  });

  it("treats a repeated delete as success", async () => {
    mocks.mockSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([
        { id: PROD_A, deletedAt: new Date("2026-11-27T08:00:00.000Z") },
      ]),
    });
    const result = await deleteCatalogProduct(actorA, PROD_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.deleted).toBe(true);
    expect(mocks.mockUpdate).not.toHaveBeenCalled();
  });

  it("builds a complete POS catalog including inactive products and TND precision", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "TND" }]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockResolvedValue([
          {
            product: {
              ...productRow,
              priceCents: 3500,
              currency: "TND",
              status: "inactive",
            },
            categoryName: "Drinks",
          },
        ]),
      });

    const result = await getPosCatalogForOrg(ORG_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.complete).toBe(true);
    expect(result.data.orgId).toBe(ORG_A);
    expect(result.data.currency).toBe("TND");
    expect(result.data.currencyPrecision).toBe(3);
    expect(result.data.products).toHaveLength(1);
    expect(result.data.products[0]?.priceCents).toBe(3500);
    expect(result.data.products[0]?.active).toBe(false);
    expect(result.data.products[0]?.assignedToDevice).toBe(true);
    expect(result.data.products[0]?.availableOnDevice).toBe(false);
    expect(result.data.products[0]?.deleted).toBe(false);
    expect(result.data.products[0]).not.toHaveProperty("orgId");
  });

  it("includes deleted products as POS tombstones", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "TND" }]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockResolvedValue([
          {
            product: {
              ...productRow,
              deletedAt: new Date("2026-11-27T08:00:00.000Z"),
              status: "active",
            },
            categoryName: "Drinks",
          },
        ]),
      });

    const result = await getPosCatalogForOrg(ORG_A, "33333333-3333-3333-3333-333333333333");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.products[0]?.deleted).toBe(true);
    expect(result.data.products[0]?.active).toBe(false);
    expect(result.data.products[0]?.assignedToDevice).toBe(false);
    expect(result.data.products[0]?.availableOnDevice).toBe(false);
  });

  it("returns an empty complete POS catalog", async () => {
    mocks.mockSelect
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue([{ currency: "EUR" }]),
      })
      .mockReturnValueOnce({
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        orderBy: vi.fn().mockResolvedValue([]),
      });

    const result = await getPosCatalogForOrg(ORG_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.complete).toBe(true);
    expect(result.data.products).toEqual([]);
    expect(result.data.currencyPrecision).toBe(2);
  });
});
