import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { sql as dsql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applyOrgSubscriptionLifecycleAction,
  insertSelfServiceTrialLifecycle,
  listOrgSubscriptionLifecycleEvents,
  loadOrgEntitlement,
  loadOrgSubscriptionLifecycle,
} from "../orgSubscriptionLifecycle.js";
import { db } from "../../db/client.js";

/**
 * WAVE2-A — migration 058 against a live disposable database (isolated runner
 * only). The runtime connection (DATABASE_URL) is the restricted caisty_app;
 * fixtures (a throwaway organization, removed by cascade) use FIXTURE_DATABASE_URL.
 * Skipped unless CAISTY_PG_INTEGRATION=1 and 058 is present.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

describe.skipIf(!LIVE)("058 subscription lifecycle (live)", () => {
  let fx: ReturnType<typeof postgres>;
  let has058 = false;
  let adminId = "";
  const orgId = randomUUID();
  const org2 = randomUUID();

  beforeAll(async () => {
    fx = postgres(process.env.FIXTURE_DATABASE_URL as string, { max: 1, onnotice: () => {} });
    const [r] = await fx`SELECT to_regclass('public.org_subscription_lifecycle') IS NOT NULL AS ok`;
    has058 = r.ok === true;
    if (!has058) return;
    const [a] = await fx`SELECT id FROM admin_users ORDER BY id LIMIT 1`;
    adminId = String(a.id);
    for (const id of [orgId, org2]) {
      await fx`INSERT INTO orgs (id, name, slug) VALUES (${id}, 'W2A lifecycle probe', ${"w2a-" + id.slice(0, 8)})`;
    }
  });
  afterAll(async () => {
    if (has058) await fx`DELETE FROM orgs WHERE id IN (${orgId}, ${org2})`;
    await fx?.end();
  });

  it("unmanaged organization: allowed", async (ctx) => {
    if (!has058) ctx.skip();
    const e = await loadOrgEntitlement(orgId);
    expect(e).toMatchObject({ status: "ok", entitlement: { state: "unmanaged", newSalesAllowed: true } });
  });

  it("admin lifecycle: start trial → enforce → suspend (blocked) → activate; revisions + audit", async (ctx) => {
    if (!has058) ctx.skip();
    const base = { orgId, adminUserId: adminId, reason: "W2A isolated acceptance probe" };
    const t = await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: 0, action: { action: "start_trial" } });
    expect(t.ok).toBe(true);
    if (!t.ok) return;
    const r = t.lifecycle.record!;
    expect(r.trialEndsAt!.getTime() - r.trialStartedAt!.getTime()).toBe(30 * 24 * 3600 * 1000);
    expect(r.enforced).toBe(false);

    const stale = await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: 0, action: { action: "expire" } });
    expect(stale).toMatchObject({ ok: false, code: "revision_conflict" });

    expect((await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: 1, action: { action: "set_enforcement", enforced: true } })).ok).toBe(true);
    expect((await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: 2, action: { action: "suspend" } })).ok).toBe(true);
    const blocked = await loadOrgEntitlement(orgId);
    expect(blocked).toMatchObject({ status: "ok", entitlement: { state: "suspended", newSalesAllowed: false } });

    const bad = await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: 3, action: { action: "start_trial" } });
    expect(bad).toMatchObject({ ok: false, code: "invalid_transition" });

    const end = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    const act = await applyOrgSubscriptionLifecycleAction({ ...base, expectedRevision: 3, action: { action: "activate", plan: "pro", periodEnd: end } });
    expect(act.ok).toBe(true);
    if (act.ok) {
      expect(act.entitlement).toMatchObject({ state: "active", plan: "pro", seatLimit: 3, newSalesAllowed: true });
      // trial dates unchanged by the activation
      expect(act.lifecycle.record!.trialEndsAt!.getTime()).toBe(r.trialEndsAt!.getTime());
    }
    const events = await listOrgSubscriptionLifecycleEvents(orgId);
    expect(events.map((e) => [e.revision, e.action, e.state])).toEqual([
      [4, "activate", "active"],
      [3, "suspend", "suspended"],
      [2, "set_enforcement", "trialing"],
      [1, "start_trial", "trialing"],
    ]);
    expect(events.every((e) => e.updatedByAdminUserId === adminId && e.changeSource === "admin")).toBe(true);
  });

  it("runtime role cannot delete lifecycle rows or rewrite events", async (ctx) => {
    if (!has058) ctx.skip();
    await expect(db.execute(dsql`DELETE FROM org_subscription_lifecycle WHERE org_id = ${orgId}`)).rejects.toThrow();
    await expect(db.execute(dsql`UPDATE org_subscription_lifecycle_events SET change_reason = 'tampered tampered' WHERE org_id = ${orgId}`)).rejects.toThrow();
    const after = await loadOrgSubscriptionLifecycle(orgId);
    expect(after.record?.revision).toBe(4);
  });

  it("self-service trial: enforced, once per organization", async (ctx) => {
    if (!has058) ctx.skip();
    const run = (q: ReturnType<typeof dsql>) => db.execute(q);
    expect(await insertSelfServiceTrialLifecycle(run, org2)).toBe("created");
    expect(await insertSelfServiceTrialLifecycle(run, org2)).toBe("exists");
    const s = await loadOrgSubscriptionLifecycle(org2);
    expect(s).toMatchObject({ source: "server", changeSource: "self_service", record: { state: "trialing", enforced: true, plan: "trial" } });
    const e = await loadOrgEntitlement(org2);
    expect(e).toMatchObject({ status: "ok", entitlement: { state: "trialing", newSalesAllowed: true, daysRemaining: 33 } });
  });
});
