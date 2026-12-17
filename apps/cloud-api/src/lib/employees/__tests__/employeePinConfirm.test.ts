import { describe, expect, it, vi } from "vitest";

import { confirmEmployeePin } from "../employeePinConfirm.js";

const ORG = "11111111-1111-1111-1111-111111111111";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const EMP = "e-1";

function deps(opts: { allowed?: boolean; afterAllowed?: boolean; pinOk?: boolean; credential?: unknown } = {}) {
  const rateLimit = {
    check: vi.fn(async () => ({ allowed: opts.allowed ?? true, retryAfterMs: 5_000 })),
    recordFailure: vi.fn(async () => ({ allowed: opts.afterAllowed ?? true, retryAfterMs: 60_000 })),
    clearFailures: vi.fn(async () => {}),
  };
  const credential =
    opts.credential === undefined
      ? { employeeId: EMP, orgId: ORG, pinHash: "hash", revokedAt: null, rotatedAt: null }
      : opts.credential;
  return {
    rateLimit,
    findCredential: vi.fn(async () => credential as never),
    verifyPin: vi.fn(async () => opts.pinOk ?? true),
  };
}

const input = (pin: unknown) => ({ orgId: ORG, deviceId: DEVICE, employeeId: EMP, pin });

describe("confirmEmployeePin (FIX.03A QA-064)", () => {
  it("accepts the employee's own PIN and clears failures", async () => {
    const d = deps();
    await expect(confirmEmployeePin(input("1234"), d)).resolves.toEqual({ ok: true });
    expect(d.rateLimit.clearFailures).toHaveBeenCalledWith({ orgId: ORG, employeeId: EMP, deviceId: DEVICE });
  });

  it("requires a PIN", async () => {
    const d = deps();
    const r = await confirmEmployeePin(input(""), d);
    expect(r).toMatchObject({ ok: false, code: "PIN_REQUIRED", statusCode: 400 });
    expect(d.findCredential).not.toHaveBeenCalled();
  });

  it("rejects a wrong PIN and counts the failure", async () => {
    const d = deps({ pinOk: false });
    const r = await confirmEmployeePin(input("9999"), d);
    expect(r).toMatchObject({ ok: false, code: "PIN_INVALID", statusCode: 401 });
    expect(d.rateLimit.recordFailure).toHaveBeenCalledTimes(1);
  });

  it("locks out after too many wrong PINs (same limiter as the PIN sign-in)", async () => {
    const d = deps({ pinOk: false, afterAllowed: false });
    const r = await confirmEmployeePin(input("9999"), d);
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED", statusCode: 429, retryAfterMs: 60_000 });
  });

  it("refuses while locked out without checking the PIN", async () => {
    const d = deps({ allowed: false });
    const r = await confirmEmployeePin(input("1234"), d);
    expect(r).toMatchObject({ ok: false, code: "RATE_LIMITED", statusCode: 429 });
    expect(d.verifyPin).not.toHaveBeenCalled();
  });

  it("rejects a revoked credential or one of another organization", async () => {
    for (const credential of [
      { employeeId: EMP, orgId: ORG, pinHash: "hash", revokedAt: new Date(), rotatedAt: null },
      { employeeId: EMP, orgId: "other", pinHash: "hash", revokedAt: null, rotatedAt: null },
      null,
    ]) {
      const d = deps({ credential });
      const r = await confirmEmployeePin(input("1234"), d);
      expect(r).toMatchObject({ ok: false, code: "PIN_INVALID" });
      expect(d.verifyPin).not.toHaveBeenCalled();
    }
  });

  it("rejects a malformed PIN as invalid (counted)", async () => {
    const d = deps();
    const r = await confirmEmployeePin(input("12ab"), d);
    expect(r).toMatchObject({ ok: false, code: "PIN_INVALID" });
    expect(d.rateLimit.recordFailure).toHaveBeenCalled();
  });
});
