import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const CUSTOMER_A = "22222222-2222-2222-2222-222222222222";
const RECEIPT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_RECEIPT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EVENT_A = "e5854ff7-439a-4284-883f-675cc70ed620";

const mocks = vi.hoisted(() => ({
  verifyPortalToken: vi.fn(),
  listCorrectionDocumentsForReceipt: vi.fn(),
  getCorrectionDocumentByEventId: vi.fn(),
  fetchPortalReceiptDetail: vi.fn(),
  fetchPortalReceiptsPage: vi.fn(),
}));

vi.mock("../../lib/portalJwt.js", () => ({
  verifyPortalToken: mocks.verifyPortalToken,
}));

vi.mock("../../lib/correctionReceiptDocumentService.js", () => ({
  listCorrectionDocumentsForReceipt: mocks.listCorrectionDocumentsForReceipt,
  getCorrectionDocumentByEventId: mocks.getCorrectionDocumentByEventId,
}));

vi.mock("../../lib/portalReceiptsPage.js", () => ({
  fetchPortalReceiptDetail: mocks.fetchPortalReceiptDetail,
  fetchPortalReceiptsPage: mocks.fetchPortalReceiptsPage,
}));

import { registerPortalReceiptsRoutes } from "../portal-receipts.js";

function authHeader() {
  return { authorization: "Bearer test-token" };
}

describe("Portal correction document routes", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPortalReceiptsRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyPortalToken.mockReturnValue({
      customerId: CUSTOMER_A,
      orgId: ORG_A,
    });
    mocks.listCorrectionDocumentsForReceipt.mockResolvedValue({
      ok: true,
      page: {
        totalCount: 1,
        limit: 50,
        offset: 0,
        ordering: { fields: ["occurredAt", "correctionDocumentId"], direction: "asc" },
        corrections: [{ correctionDocumentId: EVENT_A, originalReceiptId: RECEIPT }],
      },
    });
    mocks.getCorrectionDocumentByEventId.mockResolvedValue({
      ok: true,
      document: {
        correctionDocumentId: EVENT_A,
        originalReceiptId: RECEIPT,
        organizationId: ORG_A,
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("lists corrections for an authorized portal receipt", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/portal/receipts/${RECEIPT}/corrections`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(mocks.listCorrectionDocumentsForReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: ORG_A,
        receiptId: RECEIPT,
        customerId: CUSTOMER_A,
      }),
    );
  });

  it("returns one document only when the event belongs to the requested receipt", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/portal/receipts/${RECEIPT}/corrections/${EVENT_A}`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.getCorrectionDocumentByEventId).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: ORG_A,
        eventId: EVENT_A,
        originalReceiptId: RECEIPT,
        customerId: CUSTOMER_A,
      }),
    );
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
      url: `/portal/receipts/${OTHER_RECEIPT}/corrections/${EVENT_A}`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("event_receipt_mismatch");
  });

  it("does not expose another organization's documents", async () => {
    mocks.verifyPortalToken.mockReturnValue({
      customerId: CUSTOMER_A,
      orgId: ORG_B,
    });
    mocks.getCorrectionDocumentByEventId.mockResolvedValue({
      ok: false,
      code: "correction_document_not_found",
      message: "Correction document not found.",
      statusCode: 404,
    });
    const res = await app.inject({
      method: "GET",
      url: `/portal/receipts/${RECEIPT}/corrections/${EVENT_A}`,
      headers: authHeader(),
    });
    expect(res.statusCode).toBe(404);
    expect(mocks.getCorrectionDocumentByEventId).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG_B }),
    );
  });

  it("rejects missing portal authentication", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/portal/receipts/${RECEIPT}/corrections`,
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.listCorrectionDocumentsForReceipt).not.toHaveBeenCalled();
  });
});
