// FINANCIAL.GATES.1 — GET /pos/financial-gates: unreadable configuration is never "disabled".
import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerFinancialGatesRoutes } from "../financial-gates.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEV = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  authenticatePosDeviceRequest: vi.fn(),
  loadOrgFinancialGates: vi.fn(),
  enabled: vi.fn(),
  entitlement: vi.fn(),
}));

vi.mock("../../lib/orgSubscriptionLifecycle.js", () => ({
  isSelfServiceLifecycleTrialEnabled: mocks.enabled, loadOrgEntitlement: mocks.entitlement,
}));
vi.mock("../../lib/posDeviceCredentials.js", () => ({
  authenticatePosDeviceRequest: mocks.authenticatePosDeviceRequest,
}));
vi.mock("../../lib/platformAdminAuth.js", () => ({ assertPlatformSuperadmin: vi.fn(async () => false) }));
vi.mock("../../lib/financialGates.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/financialGates.js")>();
  return {
    ...actual,
    loadOrgFinancialGates: mocks.loadOrgFinancialGates,
    listOrgFinancialGateEvents: vi.fn(async () => []),
    saveOrgFinancialGates: vi.fn(),
  };
});

const app = Fastify();
beforeAll(async () => {
  await registerFinancialGatesRoutes(app);
  await app.ready();
});
afterAll(() => app.close());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.enabled.mockReturnValue(false);
  mocks.authenticatePosDeviceRequest.mockResolvedValue({ ok: true, context: { orgId: ORG, deviceId: DEV } });
});

const base = { checkoutInclusiveVatReady: false, cloudPosRefundReady: false, revision: 0, updatedAt: null, updatedByAdminId: null, reason: null };

describe("GET /pos/financial-gates", () => {
  it("returns a device-scoped blocked decision without changing financial gates", async () => {
    mocks.enabled.mockReturnValue(true);
    mocks.loadOrgFinancialGates.mockResolvedValue({ ...base, orgId: ORG, source: "default" });
    mocks.entitlement.mockResolvedValue({ status: "ok", entitlement: { enforced: true, newSalesAllowed: false } });
    const res = await app.inject({ method: "GET", url: "/pos/financial-gates" });
    expect(res.json()).toMatchObject({ subscriptionEntitlement: { orgId: ORG, deviceId: DEV, newSalesAllowed: false },
      gates: { checkoutInclusiveVatReady: false } });
    expect(mocks.entitlement).toHaveBeenCalledWith(ORG);
    mocks.entitlement.mockResolvedValue({ status: "unavailable" });
    expect((await app.inject({ method: "GET", url: "/pos/financial-gates" })).statusCode).toBe(503);
  });

  it("storage unavailable → 503, no gate values in the answer", async () => {
    mocks.loadOrgFinancialGates.mockResolvedValue({ ...base, orgId: ORG, source: "unavailable" });
    const res = await app.inject({ method: "GET", url: "/pos/financial-gates" });
    expect(res.statusCode).toBe(503);
    const body = res.json();
    expect(body).toMatchObject({ ok: false, code: "financial_gates_unavailable" });
    expect(body.gates).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("no row (default) → 200 with both gates false for the device's own organization", async () => {
    mocks.loadOrgFinancialGates.mockResolvedValue({ ...base, orgId: ORG, source: "default" });
    const res = await app.inject({ method: "GET", url: "/pos/financial-gates" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, orgId: ORG, deviceId: DEV, gates: { checkoutInclusiveVatReady: false, cloudPosRefundReady: false } });
    expect(mocks.loadOrgFinancialGates).toHaveBeenCalledWith(ORG);
  });

  it("device authentication failure → no configuration read", async () => {
    mocks.authenticatePosDeviceRequest.mockResolvedValue({ ok: false, statusCode: 401, code: "invalid_credentials" });
    const res = await app.inject({ method: "GET", url: "/pos/financial-gates" });
    expect(res.statusCode).toBe(401);
    expect(mocks.loadOrgFinancialGates).not.toHaveBeenCalled();
  });
});
