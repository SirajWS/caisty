// WAVE2-A — lifecycle storage with a mocked executor: unreadable never means
// "allowed", missing 058 means unmanaged, input validation before any write.
import { afterEach, describe, expect, it } from "vitest";

import {
  __setSubscriptionLifecycleDepsForTests,
  applyOrgSubscriptionLifecycleAction,
  isSelfServiceLifecycleTrialEnabled,
  loadOrgEntitlement,
  loadOrgSubscriptionLifecycle,
} from "../orgSubscriptionLifecycle.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN = "33333333-3333-4333-8333-333333333333";

function text(query: unknown): string {
  const out: string[] = [];
  const walk = (c: unknown) => {
    if (c && typeof c === "object" && "value" in (c as object)) out.push((c as { value: string[] }).value.join(""));
    else if (c && typeof c === "object" && "queryChunks" in (c as object)) (c as { queryChunks: unknown[] }).queryChunks.forEach(walk);
  };
  walk(query);
  return out.join("").replace(/\s+/g, " ");
}

function fake(opts: { storage?: boolean; probeThrows?: boolean; row?: Record<string, unknown> | null; readThrows?: boolean }) {
  const statements: string[] = [];
  __setSubscriptionLifecycleDepsForTests({
    exec: (async (q: unknown) => {
      const t = text(q);
      statements.push(t);
      if (t.includes("to_regclass('public.org_subscription_lifecycle')")) {
        if (opts.probeThrows) throw new Error("down");
        return [{ ok: opts.storage ?? true }];
      }
      if (t.includes("FROM org_subscription_lifecycle WHERE")) {
        if (opts.readThrows) throw new Error("down");
        return opts.row ? [opts.row] : [];
      }
      if (t.includes("FROM orgs")) return [{ id: ORG }];
      return [];
    }) as never,
  });
  return statements;
}

afterEach(() => __setSubscriptionLifecycleDepsForTests({ exec: null, env: null }));

const goodRow = {
  org_id: ORG,
  state: "suspended",
  plan: "pro",
  suspended_from: "active",
  enforced: true,
  revision: 5,
  change_source: "admin",
  last_action: "suspend",
};

describe("loading", () => {
  it("no 058 → default (unmanaged, allowed)", async () => {
    fake({ storage: false });
    expect((await loadOrgSubscriptionLifecycle(ORG)).source).toBe("default");
    expect(await loadOrgEntitlement(ORG)).toMatchObject({ status: "ok", entitlement: { state: "unmanaged", newSalesAllowed: true } });
  });

  it("probe or read errors → unavailable, never allowed", async () => {
    fake({ probeThrows: true });
    expect(await loadOrgEntitlement(ORG)).toEqual({ status: "unavailable" });
    fake({ readThrows: true });
    expect(await loadOrgEntitlement(ORG)).toEqual({ status: "unavailable" });
  });

  it("a corrupt row is unavailable, not unmanaged", async () => {
    fake({ row: { ...goodRow, state: "paused" } });
    expect(await loadOrgEntitlement(ORG)).toEqual({ status: "unavailable" });
    fake({ row: { ...goodRow, org_id: "22222222-2222-4222-8222-222222222222" } });
    expect(await loadOrgEntitlement(ORG)).toEqual({ status: "unavailable" });
  });

  it("a stored enforced suspension blocks", async () => {
    fake({ row: goodRow });
    expect(await loadOrgEntitlement(ORG)).toMatchObject({ status: "ok", entitlement: { state: "suspended", newSalesAllowed: false, revision: 5 } });
  });

  it("an invalid org id never reaches the database", async () => {
    const st = fake({});
    expect((await loadOrgSubscriptionLifecycle("x")).source).toBe("unavailable");
    expect(st).toHaveLength(0);
  });
});

describe("changes", () => {
  const base = { orgId: ORG, adminUserId: ADMIN, expectedRevision: 0, reason: "manual activation by support", action: { action: "start_trial" as const } };

  it("validates admin, revision and reason before writing", async () => {
    const st = fake({});
    expect(await applyOrgSubscriptionLifecycleAction({ ...base, adminUserId: "" })).toMatchObject({ code: "invalid_request" });
    expect(await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: "1" })).toMatchObject({ code: "invalid_request" });
    expect(await applyOrgSubscriptionLifecycleAction({ ...base, reason: "short" })).toMatchObject({ code: "invalid_request" });
    expect(st).toHaveLength(0);
  });

  it("refuses without 058 and on a stale revision", async () => {
    fake({ storage: false });
    expect(await applyOrgSubscriptionLifecycleAction(base)).toMatchObject({ code: "lifecycle_storage_missing" });
    const st = fake({ row: goodRow });
    expect(await applyOrgSubscriptionLifecycleAction(base)).toMatchObject({ code: "revision_conflict" });
    expect(st.some((s) => s.includes("INSERT") || s.includes("UPDATE"))).toBe(false);
  });
});

describe("self-service switch", () => {
  it("is off unless explicitly on", () => {
    __setSubscriptionLifecycleDepsForTests({ env: {} });
    expect(isSelfServiceLifecycleTrialEnabled()).toBe(false);
    __setSubscriptionLifecycleDepsForTests({ env: { CAISTY_SUBSCRIPTION_LIFECYCLE: "on" } });
    expect(isSelfServiceLifecycleTrialEnabled()).toBe(true);
  });
});
