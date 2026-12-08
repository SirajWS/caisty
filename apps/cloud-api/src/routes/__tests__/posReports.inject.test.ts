import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const OTHER_ORG = "4a100001-aaaa-4aa1-8a01-0000000004a1";
const CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";
const DEVICE = "33333333-3333-3333-3333-333333333333";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  loadPosFinancialReportingBundle: vi.fn(),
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
vi.mock("../../lib/posDeviceAuth.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posDeviceAuth.js")>();
  return {
    ...actual,
    authenticatePosDevice: mocks.authenticatePosDevice,
  };
});

vi.mock("../../lib/portalFinancialReportingLoad.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/portalFinancialReportingLoad.js")>();
  return {
    ...actual,
    loadPosFinancialReportingBundle: mocks.loadPosFinancialReportingBundle,
  };
});

import { registerPosReportsRoutes } from "../pos-reports.js";

function authOk(overrides: Record<string, unknown> = {}) {
  return {
    ok: true as const,
    context: {
      orgId: ORG,
      customerId: CUSTOMER,
      deviceId: DEVICE,
      licenseId: "44444444-4444-4444-4444-444444444444",
      ...overrides,
    },
  };
}

const sampleFinance = {
  timezone: "Europe/Berlin",
  period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
  salePeriodSemantics: "original_sold_at",
  refundPeriodSemantics: "confirmed_event_occurred_at",
  currency: "TND",
  currencyPrecision: 3,
  original: { grossMinor: 28000, receiptCount: 2 },
  refunded: { grossMinor: 21000, confirmedEventCount: 2 },
  adjusted: { grossMinor: 7000 },
  counts: { confirmedRefundEventCount: 2 },
  exclusions: { foreignCurrency: 0 },
};

describe("GET /pos/reports/daily", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosReportsRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticatePosDevice.mockResolvedValue(authOk());
    mocks.loadPosFinancialReportingBundle.mockResolvedValue({
      finance: sampleFinance,
      aggregation: {
        originalMovements: [],
        refundedMovements: [],
        products: [],
        unattributedOriginalGrossMinor: 0,
        unattributedRefundedGrossMinor: 0,
      },
    });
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
      url: "/pos/reports/daily?date=2026-11-30",
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.loadPosFinancialReportingBundle).not.toHaveBeenCalled();
  });

  it("rejects invalid license", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/daily?date=2026-11-30&deviceId=d1&licenseKey=bad",
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.loadPosFinancialReportingBundle).not.toHaveBeenCalled();
  });

  it("rejects missing customer context", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ customerId: null }));
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/daily?date=2026-11-30&deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("customer_context_missing");
    expect(mocks.loadPosFinancialReportingBundle).not.toHaveBeenCalled();
  });

  it("rejects invalid date", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/daily?date=30-11-2026&deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("invalid_date");
  });

  it("returns organization posFinancial for an authenticated device", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/daily?date=2026-11-30&deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      ok: boolean;
      scope: string;
      timezone: string;
      orgId: string;
      posFinancial: { adjusted: { grossMinor: number }; refunded: { grossMinor: number } };
    };
    expect(body.ok).toBe(true);
    expect(body.scope).toBe("organization");
    expect(body.timezone).toBe("Europe/Berlin");
    expect(body.orgId).toBe(ORG);
    expect(body.posFinancial.adjusted.grossMinor).toBe(7000);
    expect(body.posFinancial.refunded.grossMinor).toBe(21000);
    expect(mocks.loadPosFinancialReportingBundle).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: ORG,
        customerId: CUSTOMER,
        period: {
          kind: "custom",
          period: "custom",
          from: "2026-11-30",
          to: "2026-11-30",
          timeZone: "Europe/Berlin",
        },
      }),
    );
  });

  it("does not load finance for another organization context", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ orgId: OTHER_ORG }));
    mocks.loadPosFinancialReportingBundle.mockResolvedValue({
      finance: {
        ...sampleFinance,
        original: { grossMinor: 0, receiptCount: 0 },
        refunded: { grossMinor: 0, confirmedEventCount: 0 },
        adjusted: { grossMinor: 0 },
      },
      aggregation: {
        originalMovements: [],
        refundedMovements: [],
        products: [],
        unattributedOriginalGrossMinor: 0,
        unattributedRefundedGrossMinor: 0,
      },
    });
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/daily?date=2026-11-30&deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.loadPosFinancialReportingBundle).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: OTHER_ORG }),
    );
    expect(res.json().orgId).toBe(OTHER_ORG);
    expect(res.json().posFinancial.adjusted.grossMinor).toBe(0);
  });
});

describe("GET /pos/reports/summary", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPosReportsRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticatePosDevice.mockResolvedValue(authOk());
    mocks.loadPosFinancialReportingBundle.mockResolvedValue({
      finance: {
        ...sampleFinance,
        period: { fromInclusive: "2026-11-29", toInclusive: "2026-11-30" },
      },
      aggregation: {
        originalMovements: [
          { soldAt: "2026-11-29T10:00:00.000Z", grossMinor: 78600 },
          { soldAt: "2026-11-30T10:00:00.000Z", grossMinor: 28000 },
        ],
        refundedMovements: [
          { occurredAt: "2026-11-29T12:00:00.000Z", grossMinor: 35000 },
          { occurredAt: "2026-11-30T12:00:00.000Z", grossMinor: 21000 },
        ],
        products: [],
        unattributedOriginalGrossMinor: 0,
        unattributedRefundedGrossMinor: 0,
      },
    });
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
      url: "/pos/reports/summary?from=2026-11-29&to=2026-11-30",
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.loadPosFinancialReportingBundle).not.toHaveBeenCalled();
  });

  it("returns period finance, products and revenue series for custom range", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/summary?from=2026-11-29&to=2026-11-30&deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      ok: boolean;
      scope: string;
      timezone: string;
      from: string;
      to: string;
      granularity: string;
      posFinancial: { adjusted: { grossMinor: number } };
      productReporting: { rankingBasis: string; products: unknown[] };
      revenueSeries: Array<{ adjustedGrossMinor?: number }>;
    };
    expect(body.ok).toBe(true);
    expect(body.scope).toBe("organization");
    expect(body.timezone).toBe("Europe/Berlin");
    expect(body.from).toBe("2026-11-29");
    expect(body.to).toBe("2026-11-30");
    expect(body.granularity).toBe("day");
    expect(body.posFinancial.adjusted.grossMinor).toBe(7000);
    expect(body.productReporting.rankingBasis).toBe("adjusted_gross");
    expect(Array.isArray(body.revenueSeries)).toBe(true);
    expect(mocks.loadPosFinancialReportingBundle).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: ORG,
        customerId: CUSTOMER,
        period: {
          kind: "custom",
          period: "custom",
          from: "2026-11-29",
          to: "2026-11-30",
          timeZone: "Europe/Berlin",
        },
      }),
    );
  });

  it("isolates organization context on summary", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(authOk({ orgId: OTHER_ORG }));
    const res = await app.inject({
      method: "GET",
      url: "/pos/reports/summary?period=today&deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.loadPosFinancialReportingBundle).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: OTHER_ORG }),
    );
    expect(res.json().orgId).toBe(OTHER_ORG);
  });
});
