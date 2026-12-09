import { describe, expect, it } from "vitest";

import { describePosVersionState, formatCorrectionAmount, validatePolicyReason } from "./adminOrgPolicies";

const base = { globalMinimumVersion: "0.4.0", effective: false, policy: { orgId: "o", minVersionEnforced: false, revision: 0, updatedAt: null, source: "default" as const } };

describe("validatePolicyReason", () => {
  it("requires 10 to 500 trimmed characters", () => {
    expect(validatePolicyReason("short")).not.toBeNull();
    expect(validatePolicyReason("   9 chars  ")).not.toBeNull();
    expect(validatePolicyReason("Registers updated on site")).toBeNull();
    expect(validatePolicyReason("x".repeat(501))).not.toBeNull();
  });
});

describe("describePosVersionState", () => {
  it("default is not enforced", () => {
    expect(describePosVersionState(base)).toMatch(/Not enforced/);
  });
  it("opt-in without a global minimum enforces nothing", () => {
    const v = { ...base, globalMinimumVersion: null, policy: { ...base.policy, minVersionEnforced: true } };
    expect(describePosVersionState(v)).toMatch(/nothing is enforced/);
  });
  it("effective names the version", () => {
    const v = { ...base, effective: true, policy: { ...base.policy, minVersionEnforced: true } };
    expect(describePosVersionState(v)).toContain("0.4.0");
  });
});

describe("formatCorrectionAmount", () => {
  it("formats minor units", () => {
    expect(formatCorrectionAmount(7000, "TND")).toBe("7.000 TND");
    expect(formatCorrectionAmount(1250, "EUR")).toBe("12.50 EUR");
    expect(formatCorrectionAmount(null, "EUR")).toBe("—");
  });
});
