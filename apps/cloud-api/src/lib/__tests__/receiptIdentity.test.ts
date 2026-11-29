import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
}));

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.select,
  },
}));

import { loadReceiptByIdentity, publicReceiptIdentity } from "../receiptIdentity.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "44444444-4444-4444-4444-444444444444";
const CLOUD_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LOCAL_UUID = "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05";

const receiptA = {
  id: CLOUD_ID,
  orgId: ORG_A,
  customerId: null,
  deviceId: DEVICE_A,
  localReceiptId: LOCAL_UUID,
  localOrderId: "local-o1",
  receiptNumber: "R-TEST-0001",
  netCents: 11765,
  taxCents: 2235,
  grossCents: 14000,
  currency: "TND",
  financialCalculationVersion: null,
  soldAt: new Date("2026-11-28T10:00:00.000Z"),
  status: "active",
};

function chain(rows: unknown[]) {
  const c: Record<string, unknown> = {};
  const self = () => c;
  c.from = vi.fn(self);
  c.where = vi.fn(self);
  c.limit = vi.fn(self);
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve, reject);
  return c;
}

describe("loadReceiptByIdentity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves an unambiguous Cloud UUID inside the authenticated organization", async () => {
    mocks.select.mockReturnValueOnce(chain([receiptA]));
    const result = await loadReceiptByIdentity(ORG_A, CLOUD_ID, DEVICE_A);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.receipt.id).toBe(CLOUD_ID);
  });

  it("falls through a Cloud UUID miss to a unique local receipt identity", async () => {
    mocks.select
      .mockReturnValueOnce(chain([]))
      .mockReturnValueOnce(chain([receiptA]));
    const result = await loadReceiptByIdentity(ORG_A, LOCAL_UUID, DEVICE_A);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.receipt.id).toBe(CLOUD_ID);
      expect(result.receipt.localReceiptId).toBe(LOCAL_UUID);
    }
  });

  it("rejects an ambiguous local identity match", async () => {
    const other = { ...receiptA, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", deviceId: DEVICE_B };
    mocks.select.mockReturnValueOnce(chain([receiptA, other]));
    const result = await loadReceiptByIdentity(ORG_A, "local-shared", DEVICE_A);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.statusCode).toBe(409);
      expect(result.code).toBe("ambiguous_receipt");
    }
  });

  it("does not return another organization's receipt", async () => {
    mocks.select
      .mockReturnValueOnce(chain([]))
      .mockReturnValueOnce(chain([]))
      .mockReturnValueOnce(chain([]));
    const result = await loadReceiptByIdentity(ORG_B, CLOUD_ID, DEVICE_B);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(404);
  });

  it("exposes public identity without leaking org or customer ids", async () => {
    const published = publicReceiptIdentity(receiptA);
    expect(published.cloudReceiptId).toBe(CLOUD_ID);
    expect(published.localReceiptId).toBe(LOCAL_UUID);
    expect(published).not.toHaveProperty("orgId");
    expect(published).not.toHaveProperty("customerId");
    expect(published.financialCalculationVersion).toBeNull();
  });
});
