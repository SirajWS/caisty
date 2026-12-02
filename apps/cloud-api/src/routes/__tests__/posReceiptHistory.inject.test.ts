import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const OTHER_ORG = "4a100001-aaaa-4aa1-8a01-0000000004a1";
const DEVICE = "33333333-3333-3333-3333-333333333333";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  fetchPosReceiptHistoryPage: vi.fn(),
}));

vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

vi.mock("../../lib/posReceiptHistory.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posReceiptHistory.js")>();
  return {
    ...actual,
    fetchPosReceiptHistoryPage: mocks.fetchPosReceiptHistoryPage,
  };
});

import { registerPosRefundRoutes } from "../pos-refunds.js";

function authOk(overrides: Record<string, unknown> = {}) {
  return {
    ok: true as const,
    context: {
      orgId: ORG,
      customerId: "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3",
      deviceId: DEVICE,
      licenseId: "44444444-4444-4444-4444-444444444444",
      ...overrides,
    },
  };
}

const samplePage = {
  ok: true as const,
  scope: "organization" as const,
  timezone: "Europe/Berlin",
  currency: "TND",
  currencyPrecision: 3,
  from: "2026-11-30",
  to: "2026-11-30",
  sort: "newest" as const,
  page: 1,
  pageSize: 20,
  total: 2,
  totalPages: 1,
  receipts: [
    {
      cloudReceiptId: "r-k17",
      localReceiptId: "local-k17",
      receiptNumber: "R20261130-K17-0001",
      soldAt: "2026-11-30T10:00:00.000Z",
      originDeviceId: "dev-k17",
      stationCode: "K17",
      deviceName: "Register K17",
      employeeLabel: null,
      paymentMethod: "CASH",
      currency: "TND",
      currencyPrecision: 3,
      originalGrossMinor: 14000,
      originalNetMinor: 11765,
      originalVatMinor: 2235,
      refundedGrossMinor: 14000,
      refundedNetMinor: null,
      refundedVatMinor: null,
      remainingGrossMinor: 0,
      receiptStatus: "refunded",
      financialStatus: "fully_refunded",
      correctionDocumentCount: 1,
      financialCalculationVersion: 2,
    },
    {
      cloudReceiptId: "r-k18",
      localReceiptId: "local-k18",
      receiptNumber: "R20261130-K18-0001",
      soldAt: "2026-11-30T11:00:00.000Z",
      originDeviceId: "dev-k18",
      stationCode: "K18",
      deviceName: "Register K18",
      employeeLabel: null,
      paymentMethod: "CARD",
      currency: "TND",
      currencyPrecision: 3,
      originalGrossMinor: 14000,
      originalNetMinor: 11765,
      originalVatMinor: 2235,
      refundedGrossMinor: 7000,
      refundedNetMinor: null,
      refundedVatMinor: null,
      remainingGrossMinor: 7000,
      receiptStatus: "partial_refund",
      financialStatus: "partially_refunded",
      correctionDocumentCount: 1,
      financialCalculationVersion: 2,
    },
  ],
};

describe("GET /pos/receipts/history", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosRefundRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticatePosDevice.mockResolvedValue(authOk());
    mocks.fetchPosReceiptHistoryPage.mockResolvedValue(samplePage);
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects missing device authentication", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_request",
      statusCode: 400,
    });
    const res = await app.inject({
      method: "GET",
      url: "/pos/receipts/history?search=R20261130-K17-0001",
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.fetchPosReceiptHistoryPage).not.toHaveBeenCalled();
  });

  it("rejects invalid license", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "GET",
      url: "/pos/receipts/history?deviceId=d1&licenseKey=bad&search=K17",
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.fetchPosReceiptHistoryPage).not.toHaveBeenCalled();
  });

  it("scopes history to authenticated organization", async () => {
    const res = await app.inject({
      method: "GET",
      url:
        "/pos/receipts/history?deviceId=d1&licenseKey=k1&search=R20261130&from=2026-11-30&to=2026-11-30&status=partially_refunded&paymentMethod=CARD&stationCode=K18&page=1&pageSize=20",
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.fetchPosReceiptHistoryPage).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: ORG,
        search: "R20261130",
        from: "2026-11-30",
        to: "2026-11-30",
        status: "partially_refunded",
        paymentMethod: "CARD",
        stationCode: "K18",
        page: "1",
        pageSize: "20",
      }),
    );
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.scope).toBe("organization");
    expect(body.receipts).toHaveLength(2);
    expect(body.receipts[0].receiptNumber).toBe("R20261130-K17-0001");
    expect(body.receipts[0].remainingGrossMinor).toBe(0);
    expect(body.receipts[1].remainingGrossMinor).toBe(7000);
  });

  it("does not accept client-supplied organization id", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ orgId: OTHER_ORG }));
    await app.inject({
      method: "GET",
      url: `/pos/receipts/history?deviceId=d1&licenseKey=k1&orgId=${ORG}&search=K17`,
    });
    expect(mocks.fetchPosReceiptHistoryPage).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: OTHER_ORG }),
    );
    expect(mocks.fetchPosReceiptHistoryPage.mock.calls[0][0].orgId).not.toBe(ORG);
  });

  it("returns query validation errors from the history lib", async () => {
    const { PosReceiptHistoryQueryError } = await import("../../lib/posReceiptHistory.js");
    mocks.fetchPosReceiptHistoryPage.mockRejectedValue(
      new PosReceiptHistoryQueryError(400, "invalid_status", "bad status"),
    );
    const res = await app.inject({
      method: "GET",
      url: "/pos/receipts/history?deviceId=d1&licenseKey=k1&status=voided",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ ok: false, code: "invalid_status" });
  });
});
