import { describe, expect, it } from "vitest";

import {
  availabilityDraftsEqual,
  availabilityWriteBody,
  productToAvailabilityDraft,
} from "./productAvailabilityDraft";
import type { CatalogProduct } from "./portalProductApi";

const product: CatalogProduct = {
  id: "p1",
  orgId: "org-a",
  name: "Coffee",
  description: null,
  priceCents: 350,
  currency: "EUR",
  category: { id: "c1", name: "Drinks" },
  imageUrl: null,
  status: "active",
  active: true,
  taxRateBps: null,
  baseUnit: null,
  saleUnitLabel: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("productAvailabilityDraft", () => {
  it("sends only availability fields and keeps selected-all as selected_devices", () => {
    expect(availabilityWriteBody({ mode: "all_devices", assignedDeviceIds: ["d1"] })).toEqual({
      availabilityMode: "all_devices",
      assignedDeviceIds: [],
    });
    expect(
      availabilityWriteBody({
        mode: "selected_devices",
        assignedDeviceIds: ["d1", "d2", "d1"],
      }),
    ).toEqual({
      availabilityMode: "selected_devices",
      assignedDeviceIds: ["d1", "d2"],
    });
    expect(availabilityWriteBody({ mode: "selected_devices", assignedDeviceIds: [] })).toEqual({
      availabilityMode: "selected_devices",
      assignedDeviceIds: [],
    });
  });

  it("reads existing product assignment without converting missing mode to selected", () => {
    expect(productToAvailabilityDraft(product)).toEqual({
      mode: "all_devices",
      assignedDeviceIds: [],
    });
    expect(
      productToAvailabilityDraft({
        ...product,
        availabilityMode: "selected_devices",
        assignedDeviceIds: ["d1"],
      }),
    ).toEqual({
      mode: "selected_devices",
      assignedDeviceIds: ["d1"],
    });
  });

  it("treats all-device drafts as equal even when leftover ids exist", () => {
    expect(
      availabilityDraftsEqual(
        { mode: "all_devices", assignedDeviceIds: ["d1"] },
        { mode: "all_devices", assignedDeviceIds: [] },
      ),
    ).toBe(true);
  });
});
