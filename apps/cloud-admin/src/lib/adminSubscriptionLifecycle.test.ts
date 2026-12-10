import { describe, expect, it } from "vitest";

import {
  adminLifecyclePath,
  lifecycleSalesSummary,
  lifecycleStateTone,
  type AdminLifecycleEntitlement,
} from "./adminSubscriptionLifecycle";

const base: AdminLifecycleEntitlement = {
  managed: true,
  state: "trialing",
  storedState: "trialing",
  plan: "trial",
  enforced: true,
  newSalesAllowed: true,
  wouldBlockNewSales: false,
  salesAllowedUntil: null,
  trialEndsAt: null,
  currentPeriodEnd: null,
  graceEndsAt: null,
  accessEndsAt: null,
  seatLimit: 1,
  revision: 1,
};

describe("admin subscription lifecycle view", () => {
  it("tones by effective state", () => {
    expect(lifecycleStateTone(base)).toBe("green");
    expect(lifecycleStateTone({ state: "trial_grace", wouldBlockNewSales: false })).toBe("amber");
    expect(lifecycleStateTone({ state: "expired", wouldBlockNewSales: true })).toBe("red");
    expect(lifecycleStateTone({ state: "suspended", wouldBlockNewSales: true })).toBe("red");
    expect(lifecycleStateTone({ state: "unmanaged", wouldBlockNewSales: false })).toBe("gray");
  });

  it("summarises what registers may do, including enforcement OFF", () => {
    expect(lifecycleSalesSummary({ ...base, managed: false, state: "unmanaged" })).toMatch(/never restricted/);
    expect(lifecycleSalesSummary({ ...base, state: "expired", wouldBlockNewSales: true })).toMatch(/blocked.*sync/);
    expect(lifecycleSalesSummary({ ...base, state: "expired", wouldBlockNewSales: true, enforced: false })).toMatch(/enforcement is OFF/);
  });

  it("builds the encoded admin path", () => {
    expect(adminLifecyclePath("a/b")).toBe("/admin/orgs/a%2Fb/subscription-lifecycle");
  });
});
