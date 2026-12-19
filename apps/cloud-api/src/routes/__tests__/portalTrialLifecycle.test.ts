// WAVE2-A — POST /portal/trial-license with the 30-day lifecycle switch:
// off → legacy path (lifecycle untouched); on → lifecycle trial + licence
// without valid_until in one transaction; once per organization; storage
// missing → 503 (no silent fallback to the short legacy trial).
import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "44444444-4444-4444-8444-444444444444";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  ready: vi.fn(),
  insertLifecycle: vi.fn(),
  hasPaid: vi.fn(),
  inserts: [] as Array<{ table: string; values: Record<string, unknown> }>,
  existingTrial: [] as unknown[],
}));

vi.mock("../../lib/portalJwt.js", () => ({ verifyPortalToken: () => ({ orgId: ORG, customerId: CUSTOMER }) }));
vi.mock("../../lib/hasUsablePaidLicense.js", () => ({ hasUsablePaidLicenseForCustomer: mocks.hasPaid }));
vi.mock("../../billing/NotificationService.js", () => ({ notificationService: { notifyTrialLicenseCreated: vi.fn(async () => undefined) } }));
vi.mock("../../lib/orgSubscriptionLifecycle.js", () => ({
  isSelfServiceLifecycleTrialEnabled: mocks.enabled,
  subscriptionLifecycleStorageReady: mocks.ready,
  insertSelfServiceTrialLifecycle: mocks.insertLifecycle,
}));
vi.mock("../../db/client.js", async () => {
  const { licenses } = await import("../../db/schema/licenses.js");
  const tableName = (t: unknown) => (t === licenses ? "licenses" : "other");
  const chain = (result: () => unknown[]) => {
    const c: Record<string, unknown> = {};
    for (const k of ["from", "where"]) c[k] = () => c;
    c.limit = async () => result();
    return c;
  };
  const insert = (t: unknown) => ({
    values: (values: Record<string, unknown>) => {
      mocks.inserts.push({ table: tableName(t), values });
      const row = { id: "lic-1", key: "CSTY-XXXX", ...values };
      const p = Promise.resolve(undefined) as Promise<unknown> & { returning?: () => Promise<unknown[]> };
      p.returning = async () => [row];
      return p;
    },
  });
  const db = {
    select: () => chain(() => (mocks.inserts.length === 0 ? mocks.existingTrial : [])),
    insert,
    // CLOUD.01D.2: the trial-history check (customerHasUsedTrial) runs through db.execute.
    execute: vi.fn(async () => (mocks.inserts.length === 0 ? mocks.existingTrial : [])),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ insert, execute: vi.fn(async () => []) }),
  };
  return { db };
});

import { registerPortalTrialLicenseRoutes } from "../portal-trial-license.js";

const app = Fastify();
beforeAll(async () => {
  await registerPortalTrialLicenseRoutes(app);
  await app.ready();
});
afterAll(() => app.close());

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inserts.length = 0;
  mocks.existingTrial = [];
  mocks.hasPaid.mockResolvedValue(false);
  mocks.enabled.mockReturnValue(true);
  mocks.ready.mockResolvedValue(true);
  mocks.insertLifecycle.mockResolvedValue("created");
});

const post = () => app.inject({ method: "POST", url: "/portal/trial-license", headers: { authorization: "Bearer t" } });

describe("POST /portal/trial-license", () => {
  it("switch off: legacy licence with valid_until, lifecycle untouched", async () => {
    mocks.enabled.mockReturnValue(false);
    const res = await post();
    expect(res.statusCode).toBe(201);
    expect(mocks.insertLifecycle).not.toHaveBeenCalled();
    const lic = mocks.inserts.find((i) => i.table === "licenses");
    expect(lic?.values.validUntil).toBeInstanceOf(Date);
    expect(Number(lic?.values.validUntil) - Number(lic?.values.validFrom)).toBe(60 * 24 * 3600000); // QA-043: 60-day trial
  });

  it("switch on: lifecycle trial + licence without valid_until", async () => {
    const res = await post();
    expect(res.statusCode).toBe(201);
    expect(mocks.insertLifecycle).toHaveBeenCalledTimes(1);
    expect(mocks.insertLifecycle.mock.calls[0][1]).toBe(ORG);
    const lic = mocks.inserts.find((i) => i.table === "licenses");
    expect(lic?.values).toMatchObject({ plan: "trial", maxDevices: 1, status: "active", validUntil: null });
  });

  it("switch on: organization already has a lifecycle → 409, no licence issued", async () => {
    mocks.insertLifecycle.mockResolvedValue("exists");
    const res = await post();
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ reason: "trial_already_used" });
    expect(mocks.inserts.find((i) => i.table === "licenses")).toBeUndefined();
  });

  it("switch on but 058 missing or unreadable → 503, nothing issued", async () => {
    for (const ready of [false, null]) {
      mocks.ready.mockResolvedValue(ready);
      const res = await post();
      expect(res.statusCode).toBe(503);
      expect(mocks.inserts).toHaveLength(0);
    }
  });

  it("a customer with an existing trial licence is refused before the lifecycle", async () => {
    mocks.existingTrial = [{ id: "old" }];
    const res = await post();
    expect(res.statusCode).toBe(409);
    expect(mocks.insertLifecycle).not.toHaveBeenCalled();
  });
});
