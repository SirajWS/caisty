// RECEIPT.CONSISTENCY.1a — the Portal receipt detail keeps the tax rate stored
// with each order line; list queries that do not select it are unchanged.
import { describe, expect, it } from "vitest";

import { groupOrderLinesByDeviceLocalId, resolveReceiptLineItems } from "../portalOrders.js";

const base = { deviceId: "d1", localOrderId: "o1", productName: "COLA", sku: "s", quantity: "2", unitPriceCents: 2000, lineTotalCents: 4000 };

describe("portal receipt line tax rate", () => {
  it("keeps the stored rate when selected", () => {
    const map = groupOrderLinesByDeviceLocalId([{ ...base, lineIndex: 0, taxRateBps: 1900 }]);
    expect(resolveReceiptLineItems(map, "d1", "o1")).toEqual([
      { productName: "COLA", sku: "s", quantity: 2, unitPriceCents: 2000, lineTotalCents: 4000, taxRateBps: 1900 },
    ]);
  });
  it("a missing stored rate stays null (never a default rate)", () => {
    const map = groupOrderLinesByDeviceLocalId([{ ...base, lineIndex: 0, taxRateBps: null }]);
    expect(resolveReceiptLineItems(map, "d1", "o1")[0].taxRateBps).toBeNull();
  });
  it("queries that do not select the rate return no rate field", () => {
    const map = groupOrderLinesByDeviceLocalId([{ ...base, lineIndex: 0 }]);
    expect(resolveReceiptLineItems(map, "d1", "o1")[0]).not.toHaveProperty("taxRateBps");
  });
});
