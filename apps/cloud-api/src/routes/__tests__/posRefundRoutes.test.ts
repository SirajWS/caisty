import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { signCatalogGrant } from "../../lib/catalogGrant.js";
import { signRefundGrant } from "../../lib/refundGrant.js";
import { registerPosRefundRoutes } from "../pos-refunds.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "44444444-4444-4444-4444-444444444444";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";
const RECEIPT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  assertRefundGrantAccount: vi.fn(),
  getPosRefundable: vi.fn(),
  executePosLineRefund: vi.fn(),
  loadReceiptByIdentity: vi.fn(),
  loadReceiptSnapshotByIdentity: vi.fn(),
}));

vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

vi.mock("../../lib/posRefundGrantService.js", () => ({
  assertRefundGrantAccount: mocks.assertRefundGrantAccount,
  issuePosRefundGrant: vi.fn(),
}));

vi.mock("../../lib/posRefundService.js", () => ({
  getPosRefundable: mocks.getPosRefundable,
  executePosLineRefund: mocks.executePosLineRefund,
}));

vi.mock("../../lib/receiptIdentity.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/receiptIdentity.js")>();
  return {
    ...actual,
    loadReceiptByIdentity: mocks.loadReceiptByIdentity,
  };
});

vi.mock("../../lib/receiptSnapshot.js", () => ({
  loadReceiptSnapshotByIdentity: mocks.loadReceiptSnapshotByIdentity,
}));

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

describe("POS refund routes", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosRefundRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticatePosDevice.mockResolvedValue(authOk());
    mocks.assertRefundGrantAccount.mockResolvedValue({ ok: true });
    mocks.getPosRefundable.mockResolvedValue({
      ok: true,
      data: { receiptId: RECEIPT, remainingAmountCents: 1000 },
    });
    mocks.executePosLineRefund.mockResolvedValue({
      ok: true,
      data: { eventId: "00000000-0000-4000-8000-000000000001", receiptId: RECEIPT },
    });
    mocks.loadReceiptSnapshotByIdentity.mockResolvedValue({
      ok: true,
      snapshot: {
        id: RECEIPT,
        localReceiptId: "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05",
        currency: "TND",
        currencyPrecision: 3,
        originalPaymentMethod: "card",
      },
    });
    mocks.loadReceiptByIdentity.mockResolvedValue({
      ok: true,
      receipt: {
        id: RECEIPT,
        orgId: ORG_A,
        customerId: null,
        deviceId: DEVICE_A,
        localReceiptId: "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05",
        localOrderId: null,
        receiptNumber: "R-TEST-0001",
        netCents: 11765,
        taxCents: 2235,
        grossCents: 14000,
        currency: "TND",
        soldAt: new Date("2026-11-28T10:00:00.000Z"),
        status: "active",
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("allows device-authenticated refundable reads without a refund grant", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/pos/receipts/${RECEIPT}/refundable`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(mocks.getPosRefundable).toHaveBeenCalled();
  });

  it("rejects unauthorized devices", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "GET",
      url: `/pos/receipts/${RECEIPT}/refundable`,
      query: { deviceId: DEVICE_A, licenseKey: "BAD" },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.getPosRefundable).not.toHaveBeenCalled();
  });

  it("rejects refund writes without a refund grant", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
        lines: [{ lineIndex: 0, qty: 1 }],
      },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("GRANT_MISSING");
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("rejects catalog.write grants as refund authorization", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: {
        authorization: `Bearer ${signCatalogGrant({ customerId: CUSTOMER, orgId: ORG_A, deviceId: DEVICE_A }).token}`,
      },
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
        lines: [{ lineIndex: 0, qty: 1 }],
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("rejects a grant bound to another device", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: {
        authorization: `Bearer ${signRefundGrant({ customerId: CUSTOMER, orgId: ORG_A, deviceId: DEVICE_B }).token}`,
      },
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
        lines: [{ lineIndex: 0, qty: 1 }],
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("GRANT_WRONG_DEVICE");
  });

  it("rejects a grant bound to another organization", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ orgId: ORG_B, deviceId: DEVICE_A }));
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: {
        authorization: `Bearer ${signRefundGrant({ customerId: CUSTOMER, orgId: ORG_A, deviceId: DEVICE_A }).token}`,
      },
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
        lines: [{ lineIndex: 0, qty: 1 }],
      },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("GRANT_WRONG_ORG");
  });

  it("returns a targeted receipt snapshot for an authenticated device", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/pos/receipts/${RECEIPT}/snapshot`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(res.json().snapshot.currencyPrecision).toBe(3);
    expect(mocks.loadReceiptSnapshotByIdentity).toHaveBeenCalledWith(
      ORG_A,
      RECEIPT,
      DEVICE_A,
    );
  });

  it("rejects snapshot lookup without device authentication", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "GET",
      url: `/pos/receipts/${RECEIPT}/snapshot`,
      query: { deviceId: DEVICE_A, licenseKey: "BAD" },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.loadReceiptSnapshotByIdentity).not.toHaveBeenCalled();
  });

  it("resolves receipt identity for an authenticated device", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/pos/receipts/identity",
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        localReceiptId: "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05",
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: true,
      identity: {
        cloudReceiptId: RECEIPT,
        localReceiptId: "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05",
      },
    });
    expect(mocks.loadReceiptByIdentity).toHaveBeenCalledWith(
      ORG_A,
      "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05",
      DEVICE_A,
    );
  });

  it("rejects identity lookup without device authentication", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "POST",
      url: "/pos/receipts/identity",
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "BAD",
        localReceiptId: "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05",
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.loadReceiptByIdentity).not.toHaveBeenCalled();
  });

  it("submits an authorized line refund", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: {
        authorization: `Bearer ${signRefundGrant({ customerId: CUSTOMER, orgId: ORG_A, deviceId: DEVICE_A }).token}`,
      },
      payload: {
        deviceId: DEVICE_A,
        licenseKey: "KEY",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
        lines: [{ lineIndex: 0, qty: 1 }],
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(mocks.executePosLineRefund).toHaveBeenCalled();
  });
});
