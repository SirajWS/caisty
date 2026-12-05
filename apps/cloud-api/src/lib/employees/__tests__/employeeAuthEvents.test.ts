/**
 * AUDIT.LOGIN.1 — pure audit-event rules and the login-core audit hook
 * (no database: the writer is replaced, the DB client is mocked).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../db/client.js", () => ({ db: {} }));

import {
  EMPLOYEE_AUTH_EVENT_TYPES,
  __setEmployeeAuthEventWriterForTests,
  buildEmployeeAuthEventRow,
  getEmployeeAuthAuditFailureCount,
  loginAuthEventToInput,
  recordEmployeeAuthEvent,
  sessionDedupeKey,
  throttleDedupeKey,
  type EmployeeAuthEventRow,
} from "../employeeAuthEvents.js";
import { hashEmployeePin } from "../employeeCredentials.js";
import {
  loginEmployeeWithPin,
  type EmployeeLoginAuthEvent,
  type EmployeeLoginDeps,
} from "../employeeLogin.js";
import { EMPLOYEE_AUTH_LOCKOUT_MS } from "../employeeAuthRateLimit.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const DEV = "22222222-2222-4222-8222-222222222222";
const EMP = "33333333-3333-4333-8333-333333333333";
const SID = "44444444-4444-4444-8444-444444444444";

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe("buildEmployeeAuthEventRow", () => {
  it("covers exactly the eight event types", () => {
    expect([...EMPLOYEE_AUTH_EVENT_TYPES]).toEqual([
      "LOGIN_SUCCESS", "LOGIN_FAILED", "LOGIN_THROTTLED", "UNLOCK_SUCCESS",
      "UNLOCK_FAILED", "LOGOUT", "SESSION_REVOKED", "SESSION_EXPIRED",
    ]);
  });

  it("keeps only allowlisted, non-sensitive metadata and valid identifiers", () => {
    const row = buildEmployeeAuthEventRow({
      orgId: ORG,
      eventType: "LOGIN_FAILED",
      employeeId: "not-a-uuid",
      deviceId: DEV,
      sessionId: "bogus",
      reasonCode: "Wrong PIN!",
      requestId: "req-12",
      metadata: {
        flow: "login",
        pin: "4826",
        pinHash: "$2b$10$abc",
        token: "eyJhbGciOi",
        authorization: "Bearer eyJ",
        body: { pin: "4826" },
        scope: "employee",
        replacedSessionId: "nope",
      },
    })!;
    expect(row).toMatchObject({
      orgId: ORG,
      employeeId: null,
      deviceId: DEV,
      sessionId: null,
      reasonCode: "wrong_pin",
      requestId: "req-12",
      metadata: { flow: "login", scope: "employee" },
    });
    expect(JSON.stringify(row)).not.toMatch(/4826|\$2b|eyJ|bearer/i);
  });

  it("rejects unknown event types and missing organizations; drops unsafe request ids", () => {
    expect(buildEmployeeAuthEventRow({ orgId: "x", eventType: "LOGIN_SUCCESS" })).toBeNull();
    expect(buildEmployeeAuthEventRow({ orgId: ORG, eventType: "PIN_SHOWN" as never })).toBeNull();
    expect(buildEmployeeAuthEventRow({ orgId: ORG, eventType: "LOGOUT", requestId: "a b<script>" })!.requestId).toBeNull();
  });
});

describe("dedupe keys", () => {
  it("one event per session and per throttling window", () => {
    expect(sessionDedupeKey("SESSION_REVOKED", SID)).toBe(`SESSION_REVOKED:${SID}`);
    const t0 = 10 * EMPLOYEE_AUTH_LOCKOUT_MS + 5;
    const a = throttleDedupeKey({ orgId: ORG, deviceId: DEV, employeeId: EMP, scope: "employee", now: t0 });
    const b = throttleDedupeKey({ orgId: ORG, deviceId: DEV, employeeId: EMP, scope: "employee", now: t0 + 60_000 });
    const c = throttleDedupeKey({ orgId: ORG, deviceId: DEV, employeeId: EMP, scope: "employee", now: t0 + EMPLOYEE_AUTH_LOCKOUT_MS });
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });
});

describe("loginAuthEventToInput", () => {
  const base: EmployeeLoginAuthEvent = {
    kind: "success", mode: "login", orgId: ORG, deviceId: DEV, employeeId: EMP, sessionId: SID, reason: "pin_verified",
  };
  it("maps outcomes to event types; UNLOCK_* only in server-set unlock mode", () => {
    expect(loginAuthEventToInput(base).eventType).toBe("LOGIN_SUCCESS");
    expect(loginAuthEventToInput({ ...base, kind: "failed" }).eventType).toBe("LOGIN_FAILED");
    expect(loginAuthEventToInput({ ...base, mode: "unlock" }).eventType).toBe("UNLOCK_SUCCESS");
    expect(loginAuthEventToInput({ ...base, mode: "unlock", kind: "failed" }).eventType).toBe("UNLOCK_FAILED");
    const throttled = loginAuthEventToInput({ ...base, kind: "throttled", scope: "device" }, "req-9");
    expect(throttled).toMatchObject({ eventType: "LOGIN_THROTTLED", requestId: "req-9", metadata: { flow: "login", scope: "device" } });
    expect(throttled.dedupeKey).toMatch(/^LOGIN_THROTTLED:/);
    expect(loginAuthEventToInput({ ...base, kind: "failed", collapse: true }).dedupeKey).toMatch(/^LOGIN_FAILED:pin_verified:/);
    expect(loginAuthEventToInput({ ...base, kind: "failed" }).dedupeKey).toBeNull();
  });
});

describe("recordEmployeeAuthEvent — safe failure handling", () => {
  it("never throws and counts failed writes", async () => {
    const before = getEmployeeAuthAuditFailureCount();
    restore = __setEmployeeAuthEventWriterForTests(async () => {
      throw new Error("connection lost");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(recordEmployeeAuthEvent({ orgId: ORG, eventType: "LOGOUT" })).resolves.toBe(false);
    expect(getEmployeeAuthAuditFailureCount()).toBe(before + 1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain(ORG);
    warn.mockRestore();
  });

  it("passes the sanitized row to the writer", async () => {
    const rows: EmployeeAuthEventRow[] = [];
    restore = __setEmployeeAuthEventWriterForTests(async (row) => {
      rows.push(row);
    });
    await recordEmployeeAuthEvent({ orgId: ORG, eventType: "LOGOUT", sessionId: SID, revocationReason: "logout" });
    expect(rows).toEqual([expect.objectContaining({ eventType: "LOGOUT", sessionId: SID, revocationReason: "logout" })]);
  });
});

describe("loginEmployeeWithPin audit hook", () => {
  async function deps(overrides: Partial<EmployeeLoginDeps> = {}) {
    const { pinHash } = await hashEmployeePin("4826");
    const events: EmployeeLoginAuthEvent[] = [];
    let failures = 0;
    const d: EmployeeLoginDeps = {
      onAuthEvent: (e) => {
        events.push(e);
      },
      findEmployeeById: async (id) =>
        id === EMP
          ? { id: EMP, orgId: ORG, displayName: "E", role: "CASHIER", status: "active", createdAt: new Date(), updatedAt: new Date(), deactivatedAt: null }
          : null,
      findCredential: async () => ({ employeeId: EMP, orgId: ORG, pinHash, revokedAt: null, rotatedAt: null }),
      listOverrides: async () => [],
      createSession: async (input) => ({ id: input.id }),
      isEmployeeAssignedToDevice: async () => true,
      rateLimit: {
        check: () => (failures >= 5 ? { allowed: false, retryAfterMs: 1000, scope: "employee" } : { allowed: true }),
        recordFailure: () => {
          failures += 1;
          return failures >= 5 ? { allowed: false, retryAfterMs: 1000, scope: "employee" } : { allowed: true };
        },
        clearFailures: () => {
          failures = 0;
        },
      },
      ...overrides,
    } as EmployeeLoginDeps;
    return { d, events };
  }
  const device = { orgId: ORG, deviceId: DEV, licenseId: "lic" };

  it("success, wrong PIN, unknown employee and lockout are reported without the PIN", async () => {
    const { d, events } = await deps();
    expect((await loginEmployeeWithPin({ device, employeeId: EMP, pin: "4826" }, d)).ok).toBe(true);
    await loginEmployeeWithPin({ device, employeeId: "55555555-5555-4555-8555-555555555555", pin: "4826" }, d);
    for (let i = 0; i < 4; i += 1) await loginEmployeeWithPin({ device, employeeId: EMP, pin: "0000" }, d);
    const throttled = await loginEmployeeWithPin({ device, employeeId: EMP, pin: "4826" }, d);
    expect(throttled.ok).toBe(false);
    expect(events.map((e) => [e.kind, e.reason, e.employeeId])).toEqual([
      ["success", "pin_verified", EMP],
      ["failed", "unknown_employee", null],
      ["failed", "wrong_pin", EMP],
      ["failed", "wrong_pin", EMP],
      ["failed", "wrong_pin", EMP],
      ["failed", "wrong_pin", EMP],
      ["throttled", "lockout_started", EMP],
      ["throttled", "locked_out", EMP],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/4826|0000/);
    expect(events.every((e) => e.mode === "login")).toBe(true);
  }, 60_000);

  it("unlock mode is reported as unlock and the replaced session ends with reason 'unlock'", async () => {
    const switchReasons: string[] = [];
    const { d, events } = await deps({
      issueSessionAtomic: async (input) => {
        switchReasons.push(input.switchReason);
        return { id: input.id };
      },
    });
    await loginEmployeeWithPin({ device, employeeId: EMP, pin: "4826", mode: "unlock" }, d);
    await loginEmployeeWithPin({ device, employeeId: EMP, pin: "4826" }, d);
    expect(events.map((e) => [e.mode, e.reason])).toEqual([
      ["unlock", "pin_verified_unlock"],
      ["login", "pin_verified"],
    ]);
    expect(switchReasons).toEqual(["unlock", "employee_switch"]);
  }, 60_000);

  it("records replaced sessions when they are revoked by a sign-in on the same device", async () => {
    const OTHER = "66666666-6666-4666-8666-666666666666";
    const { d, events } = await deps({
      issueSessionAtomic: async (input) => ({ id: input.id, revoked: [{ id: SID, employeeId: OTHER }] }),
    });
    const res = await loginEmployeeWithPin({ device, employeeId: EMP, pin: "4826" }, d);
    expect(res.ok).toBe(true);
    expect(events.map((e) => [e.kind, e.reason, e.employeeId, e.sessionId, e.revocationReason ?? null])).toEqual([
      ["session_revoked", "session_replaced", OTHER, SID, "employee_switch"],
      ["success", "pin_verified", EMP, (res as { sessionId: string }).sessionId, null],
    ]);
    const input = loginAuthEventToInput(events[0]!, "req-7");
    expect(input).toMatchObject({
      eventType: "SESSION_REVOKED",
      sessionId: SID,
      employeeId: OTHER,
      revocationReason: "employee_switch",
      dedupeKey: sessionDedupeKey("SESSION_REVOKED", SID),
    });
  }, 60_000);

  it("a failing audit hook never changes the outcome", async () => {
    const { d } = await deps({
      onAuthEvent: () => {
        throw new Error("audit down");
      },
    });
    expect((await loginEmployeeWithPin({ device, employeeId: EMP, pin: "4826" }, d)).ok).toBe(true);
    expect((await loginEmployeeWithPin({ device, employeeId: EMP, pin: "0000" }, d)).ok).toBe(false);
  }, 60_000);
});
