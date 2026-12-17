// WAVE2-A — subscription lifecycle state machine (pure).
import { describe, expect, it } from "vitest";

import {
  DAY_MS,
  LIFECYCLE_ACTIONS,
  applyLifecycleAction,
  computeTrialWindow,
  evaluateEntitlement,
  seatLimitForLifecyclePlan,
  unmanagedEntitlement,
  validateLifecycleReason,
  type LifecycleRecord,
} from "../subscriptionLifecycle.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const T0 = new Date("2026-03-20T22:30:00.000Z"); // DST change in Europe within the trial window
const at = (days: number, from = T0) => new Date(from.getTime() + days * DAY_MS);

function trial(enforced = true): LifecycleRecord {
  const r = applyLifecycleAction(null, { action: "start_trial" }, { orgId: ORG, now: T0 });
  if (!r.ok) throw new Error(r.message);
  return { ...r.next, enforced, revision: 1 };
}

function act(rec: LifecycleRecord | null, input: Parameters<typeof applyLifecycleAction>[1], now = T0) {
  return applyLifecycleAction(rec, input, { orgId: ORG, now });
}

describe("60-day trial window (UTC, QA-043)", () => {
  it("is exactly 60 × 24 hours regardless of DST", () => {
    const w = computeTrialWindow(T0);
    expect(w.trialEndsAt.getTime() - w.trialStartedAt.getTime()).toBe(1440 * 60 * 60 * 1000);
    expect(w.trialEndsAt.toISOString()).toBe("2026-05-19T22:30:00.000Z");
  });

  it("start_trial creates a trialing trial-plan record, not enforced by default", () => {
    const r = act(null, { action: "start_trial" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.next).toMatchObject({ state: "trialing", plan: "trial", enforced: false });
    expect(r.next.trialEndsAt?.toISOString()).toBe("2026-05-19T22:30:00.000Z");
  });

  it("the trial is available once per organization", () => {
    expect(act(trial(), { action: "start_trial" }).ok).toBe(false);
  });
});

describe("entitlement over time (enforced)", () => {
  it("no row = unmanaged, never blocked", () => {
    const e = evaluateEntitlement(null, T0);
    expect(e).toEqual(unmanagedEntitlement());
    expect(e.newSalesAllowed).toBe(true);
  });

  it("trialing → warning in the last 7 days → trial_grace 3 days → expired (blocked)", () => {
    const rec = trial();
    const day1 = evaluateEntitlement(rec, at(1));
    expect(day1).toMatchObject({ state: "trialing", newSalesAllowed: true, warning: false, daysRemaining: 62, seatLimit: 1 });
    expect(evaluateEntitlement(rec, at(54))).toMatchObject({ state: "trialing", warning: true, reasonCode: "trial_ending" });
    expect(evaluateEntitlement(rec, at(60))).toMatchObject({ state: "trial_grace", newSalesAllowed: true, warning: true, reasonCode: "trial_grace" });
    const end = evaluateEntitlement(rec, at(63));
    expect(end).toMatchObject({ state: "expired", newSalesAllowed: false, wouldBlockNewSales: true, reasonCode: "trial_expired", daysRemaining: null });
    expect(end.salesAllowedUntil).toBe(at(63).toISOString());
    // read access and sync are never part of the decision
    expect(end.readAccess).toBe(true);
    expect(end.syncCompletedSales).toBe(true);
  });

  it("boundary: one millisecond before the end of grace is still allowed", () => {
    const rec = trial();
    expect(evaluateEntitlement(rec, new Date(at(63).getTime() - 1)).newSalesAllowed).toBe(true);
    expect(evaluateEntitlement(rec, at(63)).newSalesAllowed).toBe(false);
  });

  it("not enforced: reports the state but never blocks", () => {
    const e = evaluateEntitlement(trial(false), at(70));
    expect(e).toMatchObject({ state: "expired", enforced: false, newSalesAllowed: true, wouldBlockNewSales: true });
  });

  it("active with a period end: past_due grace 7 days, then expired", () => {
    const r = act(trial(), { action: "activate", plan: "pro", periodEnd: at(30).toISOString() });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const rec = { ...r.next, revision: 2 };
    expect(evaluateEntitlement(rec, at(1))).toMatchObject({ state: "active", plan: "pro", seatLimit: 3, newSalesAllowed: true });
    expect(evaluateEntitlement(rec, at(31))).toMatchObject({ state: "past_due", reasonCode: "payment_grace", newSalesAllowed: true });
    expect(evaluateEntitlement(rec, at(37))).toMatchObject({ state: "expired", reasonCode: "subscription_expired", newSalesAllowed: false });
  });

  it("open-ended activation never expires by time", () => {
    const r = act(trial(), { action: "activate", plan: "business" });
    if (!r.ok) throw new Error("activate failed");
    const e = evaluateEntitlement(r.next, at(3650));
    expect(e).toMatchObject({ state: "active", salesAllowedUntil: null, seatLimit: 5, newSalesAllowed: true, warning: false });
  });

  it("suspension blocks immediately; resume restores the previous state", () => {
    const s = act(trial(), { action: "suspend" });
    if (!s.ok) throw new Error("suspend failed");
    expect(evaluateEntitlement(s.next, at(1))).toMatchObject({ state: "suspended", newSalesAllowed: false, reasonCode: "subscription_suspended" });
    const r = act(s.next, { action: "resume" });
    if (!r.ok) throw new Error("resume failed");
    expect(r.next.state).toBe("trialing");
    expect(evaluateEntitlement(r.next, at(1)).newSalesAllowed).toBe(true);
  });

  it("cancel at period end keeps sales until the end, then blocks", () => {
    const a = act(trial(), { action: "activate", plan: "starter", periodEnd: at(20).toISOString() });
    if (!a.ok) throw new Error("activate failed");
    const c = act(a.next, { action: "cancel", atPeriodEnd: true }, at(5));
    if (!c.ok) throw new Error("cancel failed");
    expect(c.next.accessEndsAt?.toISOString()).toBe(at(20).toISOString());
    expect(evaluateEntitlement(c.next, at(10))).toMatchObject({ state: "cancel_pending", newSalesAllowed: true, warning: true });
    expect(evaluateEntitlement(c.next, at(20))).toMatchObject({ state: "cancelled", newSalesAllowed: false });
  });

  it("immediate cancel blocks now", () => {
    const c = act(trial(), { action: "cancel" }, at(2));
    if (!c.ok) throw new Error("cancel failed");
    expect(evaluateEntitlement(c.next, at(2))).toMatchObject({ state: "cancelled", newSalesAllowed: false });
  });

  it("mark_past_due uses the grace days and then expires", () => {
    const a = act(trial(), { action: "activate", plan: "starter" });
    if (!a.ok) throw new Error("activate failed");
    const p = act(a.next, { action: "mark_past_due", graceDays: 5 });
    if (!p.ok) throw new Error("past_due failed");
    expect(evaluateEntitlement(p.next, at(4))).toMatchObject({ state: "past_due", warning: true, daysRemaining: 1 });
    expect(evaluateEntitlement(p.next, at(5))).toMatchObject({ state: "expired", newSalesAllowed: false });
  });

  it("corrupt / unknown stored state fails closed", () => {
    const rec = { ...trial(), state: "weird" as never };
    expect(evaluateEntitlement(rec, T0)).toMatchObject({ state: "expired", newSalesAllowed: false });
    const noEnd = { ...trial(), trialEndsAt: null };
    expect(evaluateEntitlement(noEnd, T0).newSalesAllowed).toBe(false);
  });

  it("expired is left only through activate (reactivation lifts the block)", () => {
    const e = act(trial(), { action: "expire" });
    if (!e.ok) throw new Error("expire failed");
    for (const a of ["suspend", "resume", "expire", "change_plan", "mark_past_due"] as const) {
      expect(act(e.next, { action: a, plan: "pro" } as never).ok).toBe(false);
    }
    const r = act(e.next, { action: "activate", plan: "starter" });
    expect(r.ok && evaluateEntitlement(r.next, at(100)).newSalesAllowed).toBe(true);
  });
});

describe("transition validation", () => {
  it("rejects unknown actions and invalid inputs", () => {
    const rec = trial();
    expect(act(rec, { action: "delete" } as never)).toMatchObject({ ok: false, code: "invalid_request" });
    expect(act(rec, { action: "activate", plan: "trial" })).toMatchObject({ ok: false, code: "invalid_request" });
    expect(act(rec, { action: "activate", plan: "pro", periodEnd: at(-1).toISOString() })).toMatchObject({ ok: false });
    expect(act(rec, { action: "activate", plan: "pro", periodEnd: at(800).toISOString() })).toMatchObject({ ok: false });
    expect(act(rec, { action: "activate", plan: "pro", periodEnd: "not a date" })).toMatchObject({ ok: false });
    expect(act(rec, { action: "mark_past_due" })).toMatchObject({ ok: false, code: "invalid_transition" });
    expect(act(rec, { action: "set_enforcement", enforced: "yes" })).toMatchObject({ ok: false });
    expect(act(rec, { action: "set_enforcement", enforced: true })).toMatchObject({ ok: false }); // already true
    expect(act(null, { action: "activate", plan: "pro" })).toMatchObject({ ok: false });
  });

  it("change_plan only on active/past_due and never to the same plan", () => {
    const a = act(trial(), { action: "activate", plan: "starter" });
    if (!a.ok) throw new Error("activate failed");
    expect(act(a.next, { action: "change_plan", plan: "starter" }).ok).toBe(false);
    const c = act(a.next, { action: "change_plan", plan: "business" });
    expect(c.ok && c.next.plan).toBe("business");
    expect(act(trial(), { action: "change_plan", plan: "pro" }).ok).toBe(false);
  });

  it("never changes the trial dates after the start", () => {
    const rec = trial();
    for (const action of LIFECYCLE_ACTIONS) {
      const r = act(rec, { action, plan: "pro", enforced: false } as never, at(3));
      if (r.ok) {
        expect(r.next.trialStartedAt?.getTime()).toBe(rec.trialStartedAt?.getTime());
        expect(r.next.trialEndsAt?.getTime()).toBe(rec.trialEndsAt?.getTime());
      }
    }
  });

  it("plan seat limits follow the product decision", () => {
    expect([seatLimitForLifecyclePlan("trial"), seatLimitForLifecyclePlan("starter"), seatLimitForLifecyclePlan("pro"), seatLimitForLifecyclePlan("business")]).toEqual([1, 1, 3, 5]);
  });

  it("reason must be 10–500 characters", () => {
    expect(validateLifecycleReason("short")).toBeNull();
    expect(validateLifecycleReason("  manual payment received  ")).toBe("manual payment received");
    expect(validateLifecycleReason("x".repeat(501))).toBeNull();
    expect(validateLifecycleReason(42)).toBeNull();
  });
});
