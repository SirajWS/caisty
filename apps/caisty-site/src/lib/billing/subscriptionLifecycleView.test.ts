import { describe, expect, it } from "vitest";
import { deriveSubscriptionLifecycleView, type PortalSubscriptionStatus } from "./subscriptionLifecycleView";
import { subscriptionLifecycleCopy } from "../translations/portal/subscriptionLifecycle";

const en = subscriptionLifecycleCopy.en;

const base: PortalSubscriptionStatus = {
  ok: true,
  managed: true,
  state: "trialing",
  plan: "trial",
  enforced: true,
  newSalesAllowed: true,
  wouldBlockNewSales: false,
  salesAllowedUntil: "2027-01-11T10:00:00.000Z",
  trialStartedAt: "2026-12-09T10:00:00.000Z",
  trialEndsAt: "2027-01-08T10:00:00.000Z",
  currentPeriodEnd: null,
  daysRemaining: 33,
  warning: false,
  seatLimit: 1,
};

describe("deriveSubscriptionLifecycleView", () => {
  it("hides for unmanaged organizations, failed or missing answers", () => {
    expect(deriveSubscriptionLifecycleView(null, en, "en-US").visible).toBe(false);
    expect(deriveSubscriptionLifecycleView({ ...base, managed: false, state: "unmanaged" }, en, "en-US").visible).toBe(false);
  });

  it("trial: state, plan, trial end, sales-until with days and seat count, no notice", () => {
    const v = deriveSubscriptionLifecycleView(base, en, "en-US", "UTC");
    expect(v).toMatchObject({ visible: true, stateLabel: "Free trial", planLabel: "Free trial", badgeStatus: "active", notice: null });
    expect(v.rows.map((r) => r.label)).toEqual([en.trialEndsLabel, en.salesUntilLabel, en.devicesLabel]);
    expect(v.rows[1].value).toContain("33 days remaining");
    expect(v.dataKept).toBe(en.dataKept);
  });

  it("warning window shows the date notice", () => {
    const v = deriveSubscriptionLifecycleView({ ...base, state: "trial_grace", warning: true, daysRemaining: 2 }, en, "en-US", "UTC");
    expect(v.noticeTone).toBe("warning");
    expect(v.notice).toContain("Jan");
    expect(v.badgeStatus).toBe("expired");
  });

  it("enforced block vs informational block", () => {
    const blocked = { ...base, state: "expired", newSalesAllowed: false, wouldBlockNewSales: true, daysRemaining: null };
    expect(deriveSubscriptionLifecycleView(blocked, en, "en-US")).toMatchObject({ noticeTone: "blocked", notice: en.noticeBlocked });
    expect(deriveSubscriptionLifecycleView({ ...blocked, enforced: false, newSalesAllowed: true }, en, "en-US")).toMatchObject({
      noticeTone: "info",
      notice: en.noticeNotEnforced,
    });
    expect(deriveSubscriptionLifecycleView({ ...blocked, state: "suspended" }, en, "en-US").badgeStatus).toBe("revoked");
  });
});

describe("subscriptionLifecycle translations", () => {
  it("en/de/fr/ar define the same non-empty keys and placeholders", () => {
    const keys = Object.keys(en).sort();
    for (const lng of ["de", "fr", "ar"] as const) {
      const copy = subscriptionLifecycleCopy[lng];
      expect(Object.keys(copy).sort()).toEqual(keys);
      for (const k of keys) {
        const v = copy[k as keyof typeof copy];
        expect(v.trim().length, `${lng}.${k}`).toBeGreaterThan(0);
        for (const ph of en[k as keyof typeof en].match(/\{\{\w+\}\}/g) ?? []) expect(v, `${lng}.${k}`).toContain(ph);
      }
    }
  });
});
