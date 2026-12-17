import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerPosRefundRoutes } from "../pos-refunds.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "44444444-4444-4444-4444-444444444444";
const RECEIPT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  confirmEmployeePin: vi.fn(),
  getPosRefundable: vi.fn(),
  executePosLineRefund: vi.fn(),
  loadReceiptByIdentity: vi.fn(),
  loadReceiptSnapshotByIdentity: vi.fn(),
  authorizeEmployeeSession: vi.fn(),
  loadOrgFinancialGates: vi.fn(),
  refundEventAlreadyRecorded: vi.fn(),
}));

// FINANCIAL.GATES.1 — the organization refund gate (enabled in these tests
// unless a test says otherwise).
vi.mock("../../lib/financialGates.js", () => ({
  loadOrgFinancialGates: mocks.loadOrgFinancialGates,
  refundEventAlreadyRecorded: mocks.refundEventAlreadyRecorded,
}));

vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

// FIX.03A QA-064 — the employee's own PIN confirms each refund.
vi.mock("../../lib/employees/employeePinConfirm.js", () => ({
  confirmEmployeePin: mocks.confirmEmployeePin,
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

vi.mock("../../lib/employees/employeeAuthMiddleware.js", () => ({
  authorizeEmployeeSession: mocks.authorizeEmployeeSession,
}));

vi.mock("../../lib/employees/employeeSessionStore.js", () => ({
  assertDeviceAlreadyAuthenticated: vi.fn(),
  createEmployeeAuthMiddlewareDeps: () => ({}),
  createEmployeeLoginDeps: () => ({ findCredential: vi.fn(), rateLimit: {} }),
}));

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

function employeeOk(permissions: string[]) {
  return {
    ok: true as const,
    context: { employeeId: "e-manager", orgId: ORG_A, deviceId: DEVICE_A, permissions },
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
    mocks.loadOrgFinancialGates.mockImplementation(async (orgId: string) => ({
      orgId,
      checkoutInclusiveVatReady: false,
      cloudPosRefundReady: true,
      revision: 1,
      updatedAt: null,
      source: "server",
    }));
    mocks.refundEventAlreadyRecorded.mockResolvedValue(false);
    mocks.confirmEmployeePin.mockResolvedValue({ ok: true });
    mocks.authorizeEmployeeSession.mockResolvedValue(employeeOk(["refunds.partial", "refunds.full"]));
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

  const refundPayload = (extra: Record<string, unknown> = {}) => ({
    deviceId: DEVICE_A,
    licenseKey: "KEY",
    idempotencyKey: "00000000-0000-4000-8000-000000000001",
    reasonCode: "customer_request",
    refundPaymentMethod: "cash",
    lines: [{ lineIndex: 0, qty: 1 }],
    ...extra,
  });

  it("QA-064: needs no portal owner grant — the employee session + own PIN authorize the refund", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: { "x-employee-session": "Bearer manager-token" },
      payload: refundPayload({ employeePin: "1234" }),
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.confirmEmployeePin).toHaveBeenCalledWith(
      { orgId: ORG_A, deviceId: DEVICE_A, employeeId: "e-manager", pin: "1234" },
      expect.anything(),
    );
    const call = mocks.executePosLineRefund.mock.calls[0][0];
    expect(call).not.toHaveProperty("grant");
    expect(JSON.stringify(call)).not.toContain("1234");
  });

  it("QA-064: a missing PIN blocks the refund", async () => {
    mocks.confirmEmployeePin.mockResolvedValue({ ok: false, code: "PIN_REQUIRED", message: "x", statusCode: 400 });
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: { "x-employee-session": "Bearer manager-token" },
      payload: refundPayload(),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("PIN_REQUIRED");
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("QA-064: a wrong PIN blocks the refund", async () => {
    mocks.confirmEmployeePin.mockResolvedValue({ ok: false, code: "PIN_INVALID", message: "x", statusCode: 401 });
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: { "x-employee-session": "Bearer manager-token" },
      payload: refundPayload({ employeePin: "0000" }),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("PIN_INVALID");
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("QA-064: repeated wrong PINs are throttled (429 + Retry-After)", async () => {
    mocks.confirmEmployeePin.mockResolvedValue({
      ok: false,
      code: "RATE_LIMITED",
      message: "x",
      statusCode: 429,
      retryAfterMs: 30_000,
    });
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: { "x-employee-session": "Bearer manager-token" },
      payload: refundPayload({ employeePin: "0000" }),
    });
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBe("30");
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("QA-064: the PIN is checked only after the refund permission", async () => {
    mocks.authorizeEmployeeSession.mockResolvedValue(employeeOk(["sales.create"]));
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: { "x-employee-session": "Bearer cashier" },
      payload: refundPayload({ employeePin: "1234" }),
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.confirmEmployeePin).not.toHaveBeenCalled();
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

  function refundRequest(headers: Record<string, string> = {}) {
    return app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: {
        ...headers,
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
  }

  it("EMP.1e: rejects a refund without a verified employee session", async () => {
    mocks.authorizeEmployeeSession.mockResolvedValue({
      ok: false,
      statusCode: 401,
      code: "SESSION_TOKEN_MISSING",
      message: "Employee session is required.",
    });
    const res = await refundRequest();
    expect(res.statusCode).toBe(401);
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("EMP.1e: rejects a cashier without refund permissions", async () => {
    mocks.authorizeEmployeeSession.mockResolvedValue(employeeOk(["sales.create", "receipts.read"]));
    const res = await refundRequest({ "x-employee-session": "Bearer cashier" });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("PERMISSION_DENIED");
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("EMP.1e: passes the session of this device and the employee to the refund", async () => {
    mocks.authorizeEmployeeSession.mockResolvedValue(employeeOk(["refunds.partial"]));
    const res = await refundRequest({ "x-employee-session": "Bearer manager-token" });
    expect(res.statusCode).toBe(200);
    expect(mocks.authorizeEmployeeSession).toHaveBeenCalledWith(
      // AUDIT.LOGIN.1 — the server request id is passed for audit correlation.
      { bearerToken: "manager-token", deviceOrgId: ORG_A, deviceId: DEVICE_A, requestId: expect.any(String) },
      expect.anything(),
    );
    expect(mocks.executePosLineRefund).toHaveBeenCalledWith(
      expect.objectContaining({
        employee: { employeeId: "e-manager", permissions: ["refunds.partial"] },
      }),
    );
  });

  it("submits an authorized line refund", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/pos/receipts/${RECEIPT}/refunds`,
      headers: {
        "x-employee-session": "Bearer manager-token",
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

  describe("FINANCIAL.GATES.1 CLOUD_POS_REFUND_READY", () => {
    const refundRequest = () =>
      app.inject({
        method: "POST",
        url: `/pos/receipts/${RECEIPT}/refunds`,
        headers: {
          "x-employee-session": "Bearer manager-token",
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

    it("rejects refund execution when the organization gate is disabled (default)", async () => {
      mocks.loadOrgFinancialGates.mockResolvedValue({ orgId: ORG_A, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, revision: 0, updatedAt: null, source: "default" });
      const res = await refundRequest();
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("refund_gate_disabled");
      expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
    });

    it("checks the gate of the device's own organization", async () => {
      await refundRequest();
      expect(mocks.loadOrgFinancialGates).toHaveBeenCalledWith(ORG_A);
      expect(mocks.refundEventAlreadyRecorded).not.toHaveBeenCalled();
    });

    it("a replay of an already recorded refund still returns its result after disabling", async () => {
      mocks.loadOrgFinancialGates.mockResolvedValue({ orgId: ORG_A, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, revision: 2, updatedAt: null, source: "server" });
      mocks.refundEventAlreadyRecorded.mockResolvedValue(true);
      const res = await refundRequest();
      expect(mocks.refundEventAlreadyRecorded).toHaveBeenCalledWith(ORG_A, "00000000-0000-4000-8000-000000000001");
      expect(res.statusCode).toBe(200);
      expect(mocks.executePosLineRefund).toHaveBeenCalled();
    });
  });
});
