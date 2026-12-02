import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyPortalToken: vi.fn(),
  fetchPortalOrdersPage: vi.fn(),
  fetchPortalOrderDetail: vi.fn(),
  orderBelongsToCustomer: vi.fn(),
}));

vi.mock("../../lib/portalJwt.js", () => ({
  verifyPortalToken: mocks.verifyPortalToken,
}));

vi.mock("../../lib/portalOrdersPage.js", () => ({
  fetchPortalOrdersPage: mocks.fetchPortalOrdersPage,
  fetchPortalOrderDetail: mocks.fetchPortalOrderDetail,
  orderBelongsToCustomer: mocks.orderBelongsToCustomer,
}));

import { registerPortalOrdersRoutes } from "../portal-orders.js";

const ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";

describe("GET /portal/orders serialization", () => {
  const app = Fastify({ logger: false });

  beforeAll(async () => {
    await registerPortalOrdersRoutes(app);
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
      url: "/portal/orders",
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.fetchPortalOrdersPage).not.toHaveBeenCalled();
  });

  it("returns posFinancial from the orders page without stripping it", async () => {
    mocks.fetchPortalOrdersPage.mockResolvedValue({
      timezone: "Europe/Berlin",
      period: "today",
      summary: {
        allOrdersCount: 2,
        posFinancial: { adjusted: { grossMinor: 7000 } },
      },
      posFinancial: { adjusted: { grossMinor: 7000 } },
      orders: [],
      providerOrders: [],
      receipts: [],
      recentOrders: [],
    });

    const res = await app.inject({
      method: "GET",
      url: "/portal/orders",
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
