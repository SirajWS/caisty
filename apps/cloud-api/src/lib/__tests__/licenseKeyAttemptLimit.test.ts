import { beforeEach, describe, expect, it } from "vitest";

import {
  _resetLicenseKeyAttemptLimitForTests,
  checkLicenseKeyAttempt,
  LICENSE_KEY_ATTEMPT_WINDOW_MS,
  LICENSE_KEY_MAX_DISTINCT_FAILURES,
  recordFailedLicenseKeyAttempt,
} from "../licenseKeyAttemptLimit.js";

/** LICENSE.RECOVERY.1a — server-side licence-key attempt limit (synthetic values). */
describe("licenseKeyAttemptLimit", () => {
  beforeEach(() => _resetLicenseKeyAttemptLimitForTests());

  const T0 = 1_000_000;
  const guess = (i: number) => `SYNT-GUES-${String(i).padStart(4, "0")}-XXXX`;

  it("blocks a source after the distinct-failure limit, before any key is checked", () => {
    for (let i = 0; i < LICENSE_KEY_MAX_DISTINCT_FAILURES - 1; i++) {
      expect(recordFailedLicenseKeyAttempt({ source: "10.0.0.1", key: guess(i), now: T0 + i }).blocked).toBe(false);
      expect(checkLicenseKeyAttempt({ source: "10.0.0.1", now: T0 + i }).allowed).toBe(true);
    }
    expect(recordFailedLicenseKeyAttempt({ source: "10.0.0.1", key: guess(99), now: T0 + 50 }).blocked).toBe(true);
    const gate = checkLicenseKeyAttempt({ source: "10.0.0.1", now: T0 + 60 });
    expect(gate).toMatchObject({ allowed: false });
    if (!gate.allowed) {
      expect(gate.retryAfterSeconds).toBeGreaterThan(0);
      expect(gate.retryAfterSeconds).toBeLessThanOrEqual(LICENSE_KEY_ATTEMPT_WINDOW_MS / 1000);
    }
  });

  it("does not count a stale key that a locked station keeps re-sending", () => {
    for (let i = 0; i < 500; i++) {
      recordFailedLicenseKeyAttempt({ source: "shop", key: "SYNT-OLD0-KEY0-STAL", now: T0 + i * 1000 });
      recordFailedLicenseKeyAttempt({ source: "shop", key: " synt-old0-key0-stal ", now: T0 + i * 1000 });
    }
    expect(checkLicenseKeyAttempt({ source: "shop", now: T0 + 600_000 }).allowed).toBe(true);
  });

  it("never throttles other sources (no per-device or global lockout)", () => {
    for (let i = 0; i < 50; i++) recordFailedLicenseKeyAttempt({ source: "attacker", key: guess(i), now: T0 });
    expect(checkLicenseKeyAttempt({ source: "attacker", now: T0 }).allowed).toBe(false);
    expect(checkLicenseKeyAttempt({ source: "legit-station", now: T0 }).allowed).toBe(true);
  });

  it("ends a block after the window and does not extend it with further attempts", () => {
    for (let i = 0; i < LICENSE_KEY_MAX_DISTINCT_FAILURES; i++) recordFailedLicenseKeyAttempt({ source: "s", key: guess(i), now: T0 });
    for (let i = 0; i < 100; i++) recordFailedLicenseKeyAttempt({ source: "s", key: guess(1000 + i), now: T0 + LICENSE_KEY_ATTEMPT_WINDOW_MS - 1000 });
    expect(checkLicenseKeyAttempt({ source: "s", now: T0 + LICENSE_KEY_ATTEMPT_WINDOW_MS - 1 }).allowed).toBe(false);
    expect(checkLicenseKeyAttempt({ source: "s", now: T0 + LICENSE_KEY_ATTEMPT_WINDOW_MS }).allowed).toBe(true);
  });

  it("ignores empty keys and missing sources safely", () => {
    expect(recordFailedLicenseKeyAttempt({ source: undefined, key: undefined, now: T0 })).toEqual({ blocked: false, distinctFailures: 0 });
    expect(recordFailedLicenseKeyAttempt({ source: null, key: 42, now: T0 }).blocked).toBe(false);
    expect(checkLicenseKeyAttempt({ source: null, now: T0 }).allowed).toBe(true);
  });
});
