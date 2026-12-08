import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyPortalToken: vi.fn(),
  fetchPortalDashboardBundle: vi.fn(),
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

vi.mock("../../lib/portalPosSales.js", () => ({
  fetchPortalDashboardBundle: mocks.fetchPortalDashboardBundle,
}));

import { registerPortalDashboardRoutes } from "../portal-dashboard.js";

const ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";

describe("GET /portal/dashboard/summary serialization", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPortalDashboardRoutes(app);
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
      url: "/portal/dashboard/summary",
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.fetchPortalDashboardBundle).not.toHaveBeenCalled();
  });

  it("returns posFinancial from the dashboard bundle without stripping it", async () => {
    const posFinancial = {
      currency: "TND",
      original: { grossMinor: 28000, receiptCount: 2 },
      refunded: { grossMinor: 21000, confirmedEventCount: 2 },
      adjusted: { grossMinor: 7000, netMinor: 5883, vatMinor: 1117 },
      exclusions: { foreignCurrency: 0 },
    };
    mocks.fetchPortalDashboardBundle.mockResolvedValue({
      timezone: "Europe/Berlin",
      period: "today",
      todayRevenueCents: 0,
      hasSalesData: true,
      posFinancial,
      recentOrders: [],
    });

    const res = await app.inject({
      method: "GET",
      url: "/portal/dashboard/summary",
      headers: { authorization: "Bearer test-token" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { posFinancial?: { adjusted?: { grossMinor?: number } } };
    expect(body.posFinancial?.adjusted?.grossMinor).toBe(7000);
    expect(mocks.fetchPortalDashboardBundle).toHaveBeenCalledWith(
      expect.objectContaining({ orgId: ORG, customerId: CUSTOMER }),
    );
  });
});
