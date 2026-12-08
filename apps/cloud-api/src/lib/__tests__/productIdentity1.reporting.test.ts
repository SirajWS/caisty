/**
 * REPORTS.PRODUCT.IDENTITY.1 — product reporting identity.
 * Lines with an org-verified catalog product id report as one product across
 * registers (`catalog:<id>`); lines without it keep their sku-based key, so
 * historical reports are unchanged. The name is never an identity.
 */
import { describe, expect, it } from "vitest";

import {
  aggregateFinancialReporting,
  groupProductsByDisplayName,
  mapPosRecordsToReportingInput,
} from "../financialReporting.js";

const ORG = "org-p";
const CATALOG = "0caeb25a-936c-42e1-8db8-f235fd9c1eb3";
const PERIOD = { fromInclusive: "2026-12-08", toInclusive: "2026-12-08" };

type Line = {
  receiptId: string;
  sku: string | null;
  catalogProductId?: string | null;
  productName: string;
  gross: number;
  qty?: number;
  lineIndex?: number;
};

function receipt(id: string, deviceId: string, gross: number, tax: number) {
  return {
    id,
    orgId: ORG,
    deviceId,
    localReceiptId: `l-${id}`,
    localOrderId: `o-${id}`,
    soldAt: "2026-12-08T10:00:00.000Z",
    grossCents: gross,
    netCents: gross - tax,
    taxCents: tax,
    currency: "EUR",
    status: "active",
    financialCalculationVersion: 2 as number | null,
  };
}

function originalLine(line: Line) {
  const tax = Math.round(line.gross * 0.19 / 1.19);
  return {
    receiptId: line.receiptId,
    sku: line.sku,
    ...(line.catalogProductId !== undefined ? { catalogProductId: line.catalogProductId } : {}),
    originalLineId: `${line.receiptId}-${line.lineIndex ?? 0}`,
    lineIndex: line.lineIndex ?? 0,
    productName: line.productName,
    quantity: String(line.qty ?? 1),
    finalGrossCents: line.gross,
    netCents: line.gross - tax,
    taxCents: tax,
  };
}

function report(receipts: ReturnType<typeof receipt>[], lines: Line[]) {
  const mapped = mapPosRecordsToReportingInput({
    receipts,
    payments: receipts.map((r) => ({
      orgId: ORG,
      deviceId: r.deviceId,
      localReceiptId: r.localReceiptId,
      method: "cash",
      amountCents: r.grossCents,
      currency: "EUR",
    })),
    events: [],
    originalLines: lines.map(originalLine),
  });
  return aggregateFinancialReporting({
    ...mapped,
    period: PERIOD,
    timeZone: "Europe/Berlin",
    activeCurrency: "EUR",
    orgId: ORG,
  });
}

describe("REPORTS.PRODUCT.IDENTITY.1 product reporting identity", () => {
  it("two registers selling the same catalog product produce one product row", () => {
    const result = report(
      [receipt("r1", "dev-1", 700, 112), receipt("r2", "dev-2", 1400, 224)],
      [
        { receiptId: "r1", sku: "p_dev1aaa", catalogProductId: CATALOG, productName: "Burger", gross: 700 },
        { receiptId: "r2", sku: "p_dev2zzz", catalogProductId: CATALOG, productName: "Burger", gross: 1400, qty: 2 },
      ],
    );
    expect(result.products).toHaveLength(1);
    const [row] = result.products;
    expect(row.productKey).toBe(`catalog:${CATALOG}`);
    expect(row.identityKind).toBe("catalog_product");
    expect(row.originalGrossMinor).toBe(2100);
    expect(row.originalQuantityMilli).toBe(3000);
    expect(row.productName).toBe("Burger");
    expect(groupProductsByDisplayName(result.products)).toEqual([
      expect.objectContaining({ productName: "Burger", skuCount: 1, originalGrossMinor: 2100 }),
    ]);
  });

  it("a local-only product (no catalog id) still reports by its sku", () => {
    const result = report(
      [receipt("r1", "dev-1", 300, 48)],
      [{ receiptId: "r1", sku: "p_local01", catalogProductId: null, productName: "House special", gross: 300 }],
    );
    expect(result.products.map((row) => [row.productKey, row.identityKind])).toEqual([
      ["sku:p_local01", "sku"],
    ]);
  });

  it("historical rows (no catalog column value) keep their per-device sku rows unchanged", () => {
    const receipts = [receipt("h1", "dev-1", 700, 112), receipt("h2", "dev-2", 700, 112)];
    const historical: Line[] = [
      { receiptId: "h1", sku: "p_dev1aaa", productName: "Burger", gross: 700 },
      { receiptId: "h2", sku: "p_dev2zzz", productName: "Burger", gross: 700 },
    ];
    const before = report(receipts, historical);
    const afterExplicitNull = report(
      receipts,
      historical.map((line) => ({ ...line, catalogProductId: null })),
    );
    expect(before.products.map((row) => row.productKey)).toEqual([
      "sku:p_dev1aaa",
      "sku:p_dev2zzz",
    ]);
    expect(afterExplicitNull.products).toEqual(before.products);
    expect(afterExplicitNull.original).toEqual(before.original);
  });

  it("mixes historical sku rows and new catalog rows without merging them by name", () => {
    const result = report(
      [receipt("h1", "dev-1", 700, 112), receipt("n1", "dev-1", 700, 112), receipt("n2", "dev-2", 700, 112)],
      [
        { receiptId: "h1", sku: "p_dev1aaa", productName: "Burger", gross: 700 },
        { receiptId: "n1", sku: "p_dev1aaa", catalogProductId: CATALOG, productName: "Burger", gross: 700 },
        { receiptId: "n2", sku: "p_dev2zzz", catalogProductId: CATALOG, productName: "Burger (renamed)", gross: 700 },
      ],
    );
    const keys = result.products.map((row) => [row.productKey, row.originalGrossMinor]);
    expect(keys).toEqual([
      [`catalog:${CATALOG}`, 1400],
      ["sku:p_dev1aaa", 700],
    ]);
    // Display name comes from the recorded line (first seen), never used as identity.
    expect(result.products[0].productName).toBe("Burger");
  });

  it("two different catalog products with the same name stay two rows", () => {
    const other = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const result = report(
      [receipt("r1", "dev-1", 700, 112), receipt("r2", "dev-1", 700, 112)],
      [
        { receiptId: "r1", sku: "p_a", catalogProductId: CATALOG, productName: "Coffee", gross: 700 },
        { receiptId: "r2", sku: "p_b", catalogProductId: other, productName: "Coffee", gross: 700 },
      ],
    );
    expect(result.products).toHaveLength(2);
  });

  it("refunds attributed to a catalog line land on the catalog product row", () => {
    const receipts = [receipt("r1", "dev-1", 1400, 224)];
    const mapped = mapPosRecordsToReportingInput({
      receipts,
      payments: [
        { orgId: ORG, deviceId: "dev-1", localReceiptId: "l-r1", method: "cash", amountCents: 1400, currency: "EUR" },
      ],
      events: [
        {
          eventId: "e1",
          orgId: ORG,
          receiptId: "r1",
          eventType: "partial_refund",
          occurredAt: "2026-12-08T11:00:00.000Z",
          payload: {
            financialStatus: "confirmed",
            currency: "EUR",
            amountCents: 700,
            netCents: 588,
            taxCents: 112,
            lines: [{ originalLineId: "r1-0", sku: "p_dev1aaa", qty: 1, amountCents: 700, netCents: 588, taxCents: 112 }],
          },
        },
      ],
      originalLines: [
        originalLine({ receiptId: "r1", sku: "p_dev1aaa", catalogProductId: CATALOG, productName: "Burger", gross: 1400, qty: 2 }),
      ],
    });
    const result = aggregateFinancialReporting({
      ...mapped,
      period: PERIOD,
      timeZone: "Europe/Berlin",
      activeCurrency: "EUR",
      orgId: ORG,
    });
    expect(result.products).toHaveLength(1);
    expect(result.products[0].productKey).toBe(`catalog:${CATALOG}`);
    expect(result.products[0].refundedGrossMinor).toBe(700);
  });
});
