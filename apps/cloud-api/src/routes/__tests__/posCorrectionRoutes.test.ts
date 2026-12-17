import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerPosRefundRoutes } from "../pos-refunds.js";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const DEVICE_A = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "44444444-4444-4444-4444-444444444444";
const RECEIPT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EVENT_A = "e5854ff7-439a-4284-883f-675cc70ed620";
const EVENT_OTHER = "73fc82bd-e5de-4dc8-b2e8-7b97a1eb88b1";

const mocks = vi.hoisted(() => ({
  authorizeEmployeeSession: vi.fn(),
  authenticatePosDevice: vi.fn(),
  listCorrectionDocumentsForReceipt: vi.fn(),
  getCorrectionDocumentByEventId: vi.fn(),
  loadReceiptByIdentity: vi.fn(),
  loadReceiptSnapshotByIdentity: vi.fn(),
  getPosRefundable: vi.fn(),
  executePosLineRefund: vi.fn(),
  assertRefundGrantAccount: vi.fn(),
}));

vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

vi.mock("../../lib/correctionReceiptDocumentService.js", () => ({
  listCorrectionDocumentsForReceipt: mocks.listCorrectionDocumentsForReceipt,
  getCorrectionDocumentByEventId: mocks.getCorrectionDocumentByEventId,
}));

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

vi.mock("../../lib/employees/employeeAuthMiddleware.js", () => ({
  authorizeEmployeeSession: mocks.authorizeEmployeeSession,
}));

vi.mock("../../lib/employees/employeeSessionStore.js", () => ({
  assertDeviceAlreadyAuthenticated: vi.fn(),
  createEmployeeAuthMiddlewareDeps: () => ({}),
  createEmployeeLoginDeps: () => ({}),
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

const document = {
  correctionDocumentId: EVENT_A,
  displayReference: `R20261129-K17-0002:${EVENT_A}`,
  refundEventId: EVENT_A,
  originalReceiptId: RECEIPT,
  organizationId: ORG_A,
};

describe("POS correction document routes", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosRefundRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticatePosDevice.mockResolvedValue(authOk());
    mocks.listCorrectionDocumentsForReceipt.mockResolvedValue({
      ok: true,
      page: {
        totalCount: 1,
        limit: 50,
        offset: 0,
        ordering: { fields: ["occurredAt", "correctionDocumentId"], direction: "asc" },
        corrections: [document],
      },
    });
    mocks.getCorrectionDocumentByEventId.mockResolvedValue({
      ok: true,
      document,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns the same canonical identity on repeated GET", async () => {
    const first = await app.inject({
      method: "GET",
      url: `/pos/corrections/${EVENT_A}`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    const second = await app.inject({
      method: "GET",
      url: `/pos/corrections/${EVENT_A}`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json().document.correctionDocumentId).toBe(EVENT_A);
    expect(second.json().document.correctionDocumentId).toBe(
      first.json().document.correctionDocumentId,
    );
    expect(mocks.executePosLineRefund).not.toHaveBeenCalled();
  });

  it("allows the same organization from a different authorized device", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ deviceId: DEVICE_B }));
    const res = await app.inject({
      method: "GET",
      url: `/pos/receipts/${RECEIPT}/corrections`,
      query: { deviceId: DEVICE_B, licenseKey: "KEY" },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.listCorrectionDocumentsForReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG_A, requestingDeviceId: DEVICE_B }),
    );
  });

  it("denies cross-organization access", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ orgId: ORG_B }));
    mocks.getCorrectionDocumentByEventId.mockResolvedValue({
      ok: false,
      code: "correction_document_not_found",
      message: "Correction document not found.",
      statusCode: 404,
    });
    const res = await app.inject({
      method: "GET",
      url: `/pos/corrections/${EVENT_A}`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    expect(res.statusCode).toBe(404);
    expect(mocks.getCorrectionDocumentByEventId).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG_B, eventId: EVENT_A }),
    );
  });

  it("rejects unauthorized devices without calling the read model", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "GET",
      url: `/pos/receipts/${RECEIPT}/corrections`,
      query: { deviceId: DEVICE_A, licenseKey: "BAD" },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.listCorrectionDocumentsForReceipt).not.toHaveBeenCalled();
  });

  it("rejects an unknown event", async () => {
    mocks.getCorrectionDocumentByEventId.mockResolvedValue({
      ok: false,
      code: "correction_document_not_found",
      message: "Correction document not found.",
      statusCode: 404,
    });
    const res = await app.inject({
      method: "GET",
      url: `/pos/corrections/00000000-0000-4000-8000-000000000099`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects an event that belongs to another receipt", async () => {
    mocks.getCorrectionDocumentByEventId.mockResolvedValue({
      ok: false,
      code: "event_receipt_mismatch",
      message: "This correction event does not belong to the requested receipt.",
      statusCode: 404,
    });
    const res = await app.inject({
      method: "GET",
      url: `/pos/corrections/${EVENT_OTHER}`,
      query: { deviceId: DEVICE_A, licenseKey: "KEY" },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("event_receipt_mismatch");
  });
});
