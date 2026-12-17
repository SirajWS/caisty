// WAVE2-A — subscription lifecycle routes (mocked storage / auth):
// GET /pos/entitlement answers for the device's own organization and fails
// closed (503) on an unreadable lifecycle; POST /pos/sync/batch (completed and
// offline sales) never consults the lifecycle; admin routes are superadmin-only.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerPosSyncRoutes } from "../pos-sync.js";
import { registerSubscriptionLifecycleRoutes } from "../subscription-lifecycle.js";
import { applyLifecycleAction, DAY_MS, type LifecycleRecord } from "../../lib/subscriptionLifecycle.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEV = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  authenticatePosDeviceRequest: vi.fn(),
  authenticatePosDevice: vi.fn(),
  loadOrgSubscriptionLifecycle: vi.fn(),
  applyOrgSubscriptionLifecycleAction: vi.fn(),
  processBatch: vi.fn(),
  superadmin: vi.fn(),
  portalToken: vi.fn(),
}));

vi.mock("../../lib/posDeviceCredentials.js", () => ({
  authenticatePosDeviceRequest: mocks.authenticatePosDeviceRequest,
}));
vi.mock("../../lib/posDeviceAuth.js", () => ({
  authenticatePosDevice: mocks.authenticatePosDevice,
  formatPosDeviceAuthFailure: (a: { error?: string }) => ({ ok: false, error: a.error }),
}));
vi.mock("../../lib/portalJwt.js", () => ({ verifyPortalToken: mocks.portalToken }));
vi.mock("../../lib/platformAdminAuth.js", () => ({
  assertPlatformSuperadmin: async (req: { user?: unknown }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
    const ok = mocks.superadmin();
    if (!ok) reply.code(403).send({ ok: false, error: "forbidden" });
    else (req as { user?: unknown }).user = { adminUserId: ADMIN, isAdmin: true };
    return ok;
  },
}));
vi.mock("../../lib/orgSubscriptionLifecycle.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/orgSubscriptionLifecycle.js")>();
  const { evaluateEntitlement } = await import("../../lib/subscriptionLifecycle.js");
  return {
    ...actual,
    loadOrgSubscriptionLifecycle: mocks.loadOrgSubscriptionLifecycle,
    listOrgSubscriptionLifecycleEvents: vi.fn(async () => []),
    applyOrgSubscriptionLifecycleAction: mocks.applyOrgSubscriptionLifecycleAction,
    loadOrgEntitlement: async (orgId: string, now: Date = new Date()) => {
      const stored = await mocks.loadOrgSubscriptionLifecycle(orgId);
      if (stored.source === "unavailable") return { status: "unavailable" };
      return { status: "ok", entitlement: evaluateEntitlement(stored.record, now), source: stored.source };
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
  await registerSubscriptionLifecycleRoutes(app);
  await registerPosSyncRoutes(app);
  await app.ready();
});
afterAll(() => app.close());

function expiredTrial(enforced: boolean): LifecycleRecord {
  const r = applyLifecycleAction(null, { action: "start_trial" }, { orgId: ORG, now: new Date(Date.now() - 70 * DAY_MS) }); // past the 60-day trial + 3-day grace (QA-043)
  if (!r.ok) throw new Error(r.message);
  return { ...r.next, enforced, revision: 4 };
}
const stored = (record: LifecycleRecord | null, source = record ? "server" : "default") => ({
  source,
  record,
  changeSource: record ? "self_service" : null,
  lastAction: null,
  updatedAt: null,
  createdAt: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authenticatePosDeviceRequest.mockResolvedValue({ ok: true, context: { orgId: ORG, deviceId: DEV } });
  mocks.authenticatePosDevice.mockResolvedValue({ ok: true, context: { orgId: ORG, deviceId: DEV, licenseId: "L1" } });
  mocks.processBatch.mockResolvedValue({ ok: true, results: [] });
  mocks.superadmin.mockReturnValue(true);
});

describe("GET /pos/entitlement", () => {
  it("unmanaged organization (no row / no 058): allowed, bound to org + device", async () => {
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(null));
    const res = await app.inject({ method: "GET", url: "/pos/entitlement" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.json()).toMatchObject({ ok: true, orgId: ORG, deviceId: DEV, managed: false, state: "unmanaged", newSalesAllowed: true, syncCompletedSales: true, readAccess: true });
  });

  it("enforced expired trial: new sales blocked (200 answer, not an auth error)", async () => {
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(expiredTrial(true)));
    const res = await app.inject({ method: "GET", url: "/pos/entitlement" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ ok: true, state: "expired", enforced: true, newSalesAllowed: false, lifecycleReason: "trial_expired", revision: 4 });
    // never a code the POS would treat as a licence/device lock
    expect(body.code).toBeUndefined();
    expect(body.reason).toBeUndefined();
    expect(body.error).toBeUndefined();
  });

  it("not enforced: reports the state, allows new sales, no offline deadline", async () => {
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(expiredTrial(false)));
    const body = (await app.inject({ method: "GET", url: "/pos/entitlement" })).json();
    expect(body).toMatchObject({ state: "expired", enforced: false, newSalesAllowed: true, salesAllowedUntil: null });
  });

  it("unreadable lifecycle → 503, never allowed", async () => {
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(null, "unavailable"));
    const res = await app.inject({ method: "GET", url: "/pos/entitlement" });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ ok: false, code: "entitlement_unavailable" });
  });

  it("device authentication failures pass through", async () => {
    mocks.authenticatePosDeviceRequest.mockResolvedValue({ ok: false, statusCode: 403, error: "invalid_license" });
    const res = await app.inject({ method: "GET", url: "/pos/entitlement" });
    expect(res.statusCode).toBe(403);
    expect(mocks.loadOrgSubscriptionLifecycle).not.toHaveBeenCalled();
  });
});

describe("completed sales always synchronize", () => {
  it("POST /pos/sync/batch is accepted for an enforced, expired organization and never reads the lifecycle", async () => {
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(expiredTrial(true)));
    const res = await app.inject({
      method: "POST",
      url: "/pos/sync/batch",
      headers: { "x-device-id": DEV, "x-license-key": "CSTY-TEST" },
      payload: { deviceId: DEV, licenseKey: "CSTY-TEST", events: [] },
    });
    expect(res.statusCode).toBeLessThan(400);
    expect(mocks.processBatch).toHaveBeenCalledTimes(1);
    expect(mocks.loadOrgSubscriptionLifecycle).not.toHaveBeenCalled();
  });

  it("sync, pull, receipts and licence routes do not import the lifecycle", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const f of ["pos-sync.ts", "public-license.ts", "pos-config.ts", "licenses.ts"]) {
      const src = readFileSync(join(here, "..", f), "utf8");
      expect(src, f).not.toMatch(/subscriptionLifecycle|orgSubscriptionLifecycle|subscription-lifecycle/);
    }
  });
});

describe("GET /portal/subscription-status", () => {
  it("requires a portal token and answers for its own organization without audit detail", async () => {
    expect((await app.inject({ method: "GET", url: "/portal/subscription-status" })).statusCode).toBe(401);
    mocks.portalToken.mockReturnValue({ orgId: ORG, customerId: "c1" });
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(expiredTrial(true)));
    const res = await app.inject({ method: "GET", url: "/portal/subscription-status", headers: { authorization: "Bearer x" } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ ok: true, managed: true, state: "expired", newSalesAllowed: false, plan: "trial" });
    expect(mocks.loadOrgSubscriptionLifecycle).toHaveBeenCalledWith(ORG);
    expect(JSON.stringify(body)).not.toMatch(/changeReason|adminUserId|revision/);
  });

  it("an invalid token is 401", async () => {
    mocks.portalToken.mockImplementation(() => {
      throw new Error("bad");
    });
    const res = await app.inject({ method: "GET", url: "/portal/subscription-status", headers: { authorization: "Bearer x" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("admin routes", () => {
  it("are superadmin-only", async () => {
    mocks.superadmin.mockReturnValue(false);
    expect((await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/subscription-lifecycle` })).statusCode).toBe(403);
    const post = await app.inject({ method: "POST", url: `/admin/orgs/${ORG}/subscription-lifecycle/transitions`, payload: { action: "expire" } });
    expect(post.statusCode).toBe(403);
    expect(mocks.applyOrgSubscriptionLifecycleAction).not.toHaveBeenCalled();
  });

  it("GET returns row, entitlement and events; rejects a bad org id", async () => {
    mocks.loadOrgSubscriptionLifecycle.mockResolvedValue(stored(expiredTrial(true)));
    const res = await app.inject({ method: "GET", url: `/admin/orgs/${ORG}/subscription-lifecycle` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, entitlement: { state: "expired" }, events: [] });
    expect((await app.inject({ method: "GET", url: "/admin/orgs/nope/subscription-lifecycle" })).statusCode).toBe(400);
  });

  it("POST passes action, revision, reason and the admin id; maps errors to status codes", async () => {
    mocks.applyOrgSubscriptionLifecycleAction.mockResolvedValue({ ok: false, code: "revision_conflict", current: stored(null) });
    const res = await app.inject({
      method: "POST",
      url: `/admin/orgs/${ORG}/subscription-lifecycle/transitions`,
      payload: { action: "activate", plan: "pro", expectedRevision: 3, reason: "manual payment received" },
    });
    expect(res.statusCode).toBe(409);
    expect(mocks.applyOrgSubscriptionLifecycleAction).toHaveBeenCalledWith({
      orgId: ORG,
      adminUserId: ADMIN,
      expectedRevision: 3,
      reason: "manual payment received",
      action: { action: "activate", plan: "pro" },
    });
    for (const [code, status] of [["invalid_request", 400], ["org_not_found", 404], ["invalid_transition", 409], ["lifecycle_storage_missing", 503], ["unavailable", 503]] as const) {
      mocks.applyOrgSubscriptionLifecycleAction.mockResolvedValue({ ok: false, code });
      const r = await app.inject({ method: "POST", url: `/admin/orgs/${ORG}/subscription-lifecycle/transitions`, payload: { action: "expire" } });
      expect(r.statusCode, code).toBe(status);
    }
  });
});
