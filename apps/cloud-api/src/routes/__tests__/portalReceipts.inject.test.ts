import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyPortalToken: vi.fn(),
  fetchPortalReceiptsPage: vi.fn(),
  fetchPortalReceiptDetail: vi.fn(),
  listCorrectionDocumentsForReceipt: vi.fn(),
  getCorrectionDocumentByEventId: vi.fn(),
}));

// CURRENCY.INTL.1 — organization timezone lookup (not configured: legacy calendar).
vi.mock("../../lib/orgTimezone.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/orgTimezone.js")>();
  return {
    ...actual,
    loadOrgTimeZoneSetting: vi.fn(async () => null),
    loadOrgReportingTimeZone: vi.fn(async () => actual.LEGACY_REPORTING_TIMEZONE),
  };
});
vi.mock("../../lib/portalJwt.js", () => ({
  verifyPortalToken: mocks.verifyPortalToken,
}));

vi.mock("../../lib/portalReceiptsPage.js", () => ({
  fetchPortalReceiptsPage: mocks.fetchPortalReceiptsPage,
  fetchPortalReceiptDetail: mocks.fetchPortalReceiptDetail,
}));

vi.mock("../../lib/correctionReceiptDocumentService.js", () => ({
  listCorrectionDocumentsForReceipt: mocks.listCorrectionDocumentsForReceipt,
  getCorrectionDocumentByEventId: mocks.getCorrectionDocumentByEventId,
}));

import { registerPortalReceiptsRoutes } from "../portal-receipts.js";

const ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";

describe("GET /portal/receipts serialization", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPortalReceiptsRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyPortalToken.mockReturnValue({
      customerId: CUSTOMER,
      orgId: ORG,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("rejects missing portal authentication", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/portal/receipts",
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.fetchPortalReceiptsPage).not.toHaveBeenCalled();
  });

  it("returns posFinancial without stripping it", async () => {
    mocks.fetchPortalReceiptsPage.mockResolvedValue({
      timezone: "Europe/Berlin",
      period: "today",
      summary: {
        receiptsCount: 2,
        posFinancial: { adjusted: { grossMinor: 7000 } },
      },
      posFinancial: { adjusted: { grossMinor: 7000 } },
      receipts: [],
      pagination: { total: 2, limit: 20, offset: 0, page: 1, totalPages: 1 },
    });

    const res = await app.inject({
      method: "GET",
      url: "/portal/receipts",
      headers: { authorization: "Bearer test-token" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      posFinancial?: { adjusted?: { grossMinor?: number } };
      summary?: { posFinancial?: { adjusted?: { grossMinor?: number } } };
    };
    expect(body.posFinancial?.adjusted?.grossMinor).toBe(7000);
    expect(body.summary?.posFinancial?.adjusted?.grossMinor).toBe(7000);
  });
});
