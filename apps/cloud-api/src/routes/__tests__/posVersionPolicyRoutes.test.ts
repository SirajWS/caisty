// TAX.1 R2 — minimum POS version on the routes (mocked DB / services):
// GET /pos/financial-gates refuses old builds once the organization enforces
// the minimum; POST /pos/sync/batch (completed / offline sales) is never
// affected; admin routes are superadmin-only.
import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerFinancialGatesRoutes } from "../financial-gates.js";
import { registerPosSyncRoutes } from "../pos-sync.js";
import { registerPosVersionPolicyRoutes } from "../pos-version-policy.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEV = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  authenticatePosDeviceRequest: vi.fn(),
  authenticatePosDevice: vi.fn(),
  loadOrgFinancialGates: vi.fn(),
  loadOrgPosVersionPolicy: vi.fn(),
  saveOrgPosVersionPolicy: vi.fn(),
  processBatch: vi.fn(),
  superadmin: vi.fn(),
  env: { CAISTY_POS_MIN_SUPPORTED_VERSION: undefined as string | undefined },
}));

vi.mock("../../lib/posDeviceCredentials.js", () => ({
  authenticatePosDeviceRequest: mocks.authenticatePosDeviceRequest,
}));
vi.mock("../../lib/posDeviceAuth.js", () => ({
  authenticatePosDevice: mocks.authenticatePosDevice,
  formatPosDeviceAuthFailure: (a: { code?: string }) => ({ ok: false, error: a.code }),
}));
vi.mock("../../lib/platformAdminAuth.js", () => ({
  assertPlatformSuperadmin: async (_req: unknown, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
    const ok = mocks.superadmin();
    if (!ok) reply.code(403).send({ ok: false, error: "forbidden" });
    return ok;
  },
}));
vi.mock("../../lib/financialGates.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/financialGates.js")>();
  return {
    ...actual,
    loadOrgFinancialGates: mocks.loadOrgFinancialGates,
    listOrgFinancialGateEvents: vi.fn(async () => []),
    saveOrgFinancialGates: vi.fn(),
  };
});
vi.mock("../../lib/posVersionPolicy.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/posVersionPolicy.js")>();
  return {
    ...actual,
    loadOrgPosVersionPolicy: mocks.loadOrgPosVersionPolicy,
    saveOrgPosVersionPolicy: mocks.saveOrgPosVersionPolicy,
    listOrgPosVersionPolicyEvents: vi.fn(async () => []),
    currentGlobalMinimumPosVersion: () => actual.readGlobalMinimumPosVersion(mocks.env),
    // Same logic as the library, reading the mocked organization setting.
    checkPosVersionForOrg: async (orgId: string, clientVersion: string | null) => {
      const globalMinimum = actual.readGlobalMinimumPosVersion(mocks.env);
      if (!globalMinimum) {
        return { status: "ok", decision: actual.evaluatePosVersionPolicy({ globalMinimum: null, orgEnforced: false, clientVersion }) };
      }
      const policy = await mocks.loadOrgPosVersionPolicy(orgId);
      if (policy.source === "unavailable") return { status: "unavailable", minimumVersion: globalMinimum };
      return { status: "ok", decision: actual.evaluatePosVersionPolicy({ globalMinimum, orgEnforced: policy.minVersionEnforced, clientVersion }) };
    },
  };
});
vi.mock("../../posSync/PosSyncService.js", () => ({ posSyncService: { processBatch: mocks.processBatch } }));
vi.mock("../../posSync/PosPullService.js", () => ({ posPullService: { pullChanges: vi.fn() } }));
vi.mock("../../posSync/validateSyncBatch.js", () => ({
  validateSyncBatchRequest: (body: Record<string, unknown>) => ({ ok: true, request: body }),
}));

const app = Fastify();
beforeAll(async () => {
  await registerFinancialGatesRoutes(app);
  await registerPosSyncRoutes(app);
  await registerPosVersionPolicyRoutes(app);
  await app.ready();
});
afterAll(() => app.close());

const gates = { orgId: ORG, checkoutInclusiveVatReady: true, cloudPosRefundReady: false, legacyCheckoutBlocked: false, changeSource: "admin", revision: 3, updatedAt: null, source: "server" };
const policy = (enforced: boolean, source = "server") => ({ orgId: ORG, minVersionEnforced: enforced, changeSource: "admin", revision: enforced ? 1 : 0, updatedAt: null, source });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = undefined;
  mocks.authenticatePosDeviceRequest.mockResolvedValue({ ok: true, context: { orgId: ORG, deviceId: DEV } });
  mocks.authenticatePosDevice.mockResolvedValue({ ok: true, context: { orgId: ORG, deviceId: DEV } });
  mocks.loadOrgFinancialGates.mockResolvedValue(gates);
  mocks.loadOrgPosVersionPolicy.mockResolvedValue(policy(false, "default"));
  mocks.processBatch.mockResolvedValue({ ok: true, results: [{ status: "accepted" }] });
  mocks.superadmin.mockReturnValue(true);
});

const getGates = (version?: string) =>
  app.inject({ method: "GET", url: "/pos/financial-gates", headers: version ? { "X-Caisty-Pos-Version": version } : {} });

describe("GET /pos/financial-gates with the minimum POS version", () => {
  it("no global minimum (default) → configuration for every build, organization setting not even read", async () => {
    for (const v of [undefined, "0.1.0", "9.0.0"]) {
      const res = await getGates(v);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true, gates: { checkoutInclusiveVatReady: true }, posVersionPolicy: { enforced: false, minimumVersion: null } });
    }
    expect(mocks.loadOrgPosVersionPolicy).not.toHaveBeenCalled();
  });

  it("global minimum set, organization not opted in (every existing staging organization) → unchanged", async () => {
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = "1.5.0";
    const res = await getGates();
    expect(res.statusCode).toBe(200);
    expect(res.json().posVersionPolicy).toEqual({ enforced: false, minimumVersion: null });
  });

  it("opted in: missing version (older build) → 426, no configuration in the answer", async () => {
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = "1.5.0";
    mocks.loadOrgPosVersionPolicy.mockResolvedValue(policy(true));
    const res = await getGates();
    expect(res.statusCode).toBe(426);
    const body = res.json();
    expect(body).toMatchObject({ ok: false, code: "pos_version_unsupported", reason: "pos_version_missing", minimumVersion: "1.5.0", orgId: ORG, deviceId: DEV });
    expect(body.gates).toBeUndefined();
    expect(mocks.loadOrgFinancialGates).not.toHaveBeenCalled();
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("opted in: lower → 426; equal / higher → configuration", async () => {
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = "1.5.0";
    mocks.loadOrgPosVersionPolicy.mockResolvedValue(policy(true));
    const low = await getGates("1.4.9");
    expect(low.statusCode).toBe(426);
    expect(low.json()).toMatchObject({ reason: "pos_version_below_minimum", clientVersion: "1.4.9" });
    for (const v of ["1.5.0", "1.6.2"]) {
      const res = await getGates(v);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true, posVersionPolicy: { enforced: true, minimumVersion: "1.5.0" } });
    }
  });

  it("opted in but setting unreadable → 503 (never a checkout configuration)", async () => {
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = "1.5.0";
    mocks.loadOrgPosVersionPolicy.mockResolvedValue(policy(false, "unavailable"));
    const res = await getGates("9.0.0");
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ ok: false, code: "pos_version_policy_unavailable" });
    expect(res.json().gates).toBeUndefined();
  });
});

describe("POST /pos/sync/batch is never affected by the minimum POS version", () => {
  it("older build of an enforced organization still synchronizes completed / offline sales (idempotency key passed through)", async () => {
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = "1.5.0";
    mocks.loadOrgPosVersionPolicy.mockResolvedValue(policy(true));
    for (const headers of [{}, { "X-Caisty-Pos-Version": "1.0.0" }]) {
      const res = await app.inject({
        method: "POST",
        url: "/pos/sync/batch",
        headers: { ...headers, "idempotency-key": "batch-1" },
        payload: { deviceId: DEV, licenseKey: "SYNT-HETI-CKEY-TEST", events: [{ type: "sale" }] },
      });
      expect(res.statusCode).toBe(201);
    }
    expect(mocks.processBatch).toHaveBeenCalledTimes(2);
    expect(mocks.processBatch.mock.calls[0][2]).toBe("batch-1");
    expect(mocks.loadOrgPosVersionPolicy).not.toHaveBeenCalled();
  });
});

describe("admin /admin/orgs/:orgId/pos-version-policy", () => {
  it("superadmin only", async () => {
    mocks.superadmin.mockReturnValue(false);
    expect((await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/pos-version-policy` })).statusCode).toBe(403);
    expect((await app.inject({ method: "PUT", url: `/admin/orgs/${ORG}/pos-version-policy`, payload: {} })).statusCode).toBe(403);
    expect(mocks.saveOrgPosVersionPolicy).not.toHaveBeenCalled();
  });

  it("GET shows global minimum, organization setting and whether it is effective", async () => {
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = "1.5.0";
    mocks.loadOrgPosVersionPolicy.mockResolvedValue(policy(true));
    const res = await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/pos-version-policy` });
    expect(res.json()).toMatchObject({ ok: true, globalMinimumVersion: "1.5.0", effective: true, policy: { minVersionEnforced: true } });
    mocks.env.CAISTY_POS_MIN_SUPPORTED_VERSION = undefined;
    expect((await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/pos-version-policy` })).json()).toMatchObject({ globalMinimumVersion: null, effective: false });
  });

  it("PUT maps results to status codes", async () => {
    const put = (body: object) => app.inject({ method: "PUT", url: `/admin/orgs/${ORG}/pos-version-policy`, payload: body });
    mocks.saveOrgPosVersionPolicy.mockResolvedValueOnce({ ok: true, policy: policy(true) });
    expect((await put({ expectedRevision: 0, minVersionEnforced: true, reason: "owner approved R2 opt-in" })).statusCode).toBe(200);
    mocks.saveOrgPosVersionPolicy.mockResolvedValueOnce({ ok: false, code: "invalid_request", message: "x" });
    expect((await put({})).statusCode).toBe(400);
    mocks.saveOrgPosVersionPolicy.mockResolvedValueOnce({ ok: false, code: "revision_conflict", current: policy(true) });
    expect((await put({})).statusCode).toBe(409);
    mocks.saveOrgPosVersionPolicy.mockResolvedValueOnce({ ok: false, code: "policy_storage_missing", message: "059" });
    expect((await put({})).statusCode).toBe(503);
  });
});
