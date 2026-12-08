/**
 * EMP.1b.2 — Employee authentication & session security (unit / isolated fixtures).
 * No staging DB writes. No persistent employees/devices/licenses.
 */

import { describe, expect, it, beforeEach } from "vitest";
import jwt from "jsonwebtoken";

import { env } from "../../../config/env.js";
import { verifyAdminToken, adminPasswordFingerprint, signAdminToken } from "../../adminJwt.js";
import { verifyCatalogGrant, signCatalogGrant } from "../../catalogGrant.js";
import { verifyPortalToken, signPortalToken } from "../../portalJwt.js";
import { verifyRefundGrant, signRefundGrant } from "../../refundGrant.js";
import { maxDevicesForPlan } from "../../../config/licensePlans.js";
import {
  countSeatOccupyingDevicesForLicense,
  type DeviceSeatInput,
} from "../../deviceSeatPolicy.js";
import { hashEmployeePin, verifyEmployeePin } from "../employeeCredentials.js";
import {
  authorizeEmployeeSession,
  type EmployeeAuthMiddlewareDeps,
} from "../employeeAuthMiddleware.js";
import {
  _resetEmployeeAuthRateLimitForTests,
  EMPLOYEE_AUTH_MAX_FAILURES,
  recordEmployeeAuthFailure,
  checkEmployeeAuthRateLimit,
} from "../employeeAuthRateLimit.js";
import {
  loginEmployeeWithPin,
  type EmployeeLoginDeps,
} from "../employeeLogin.js";
import { validateEmployeePinInput } from "../employeePinPolicy.js";
import {
  publicEmployeeHasCredentialFields,
  toPublicEmployee,
} from "../employeePublic.js";
import { validateEmployeeSessionState } from "../employeeSessionPolicy.js";
import {
  EMPLOYEE_SESSION_TYP,
  decodeEmployeeSessionToken,
  hashEmployeeSessionBearer,
  signEmployeeSessionToken,
} from "../employeeSessionToken.js";
import { isEmployeePermission, resolveEmployeePermission } from "../employeePermissions.js";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DEVICE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DEVICE_B = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const EMP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const EMP_B = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const CUSTOMER = "11111111-1111-4111-8111-111111111111";

const NOW = new Date("2026-06-01T12:00:00.000Z");

async function makePinHash(pin = "1234") {
  return (await hashEmployeePin(pin)).pinHash;
}

function activeEmployee(overrides: Partial<{
  id: string;
  orgId: string;
  displayName: string;
  role: string;
  status: string;
  deactivatedAt: Date | null;
}> = {}) {
  return {
    id: overrides.id ?? EMP,
    orgId: overrides.orgId ?? ORG,
    displayName: overrides.displayName ?? "Ada Cashier",
    role: overrides.role ?? "CASHIER",
    status: overrides.status ?? "active",
    createdAt: NOW,
    updatedAt: NOW,
    deactivatedAt: overrides.deactivatedAt ?? null,
  };
}

function createMemoryLoginDeps(opts: {
  employee?: ReturnType<typeof activeEmployee> | null;
  pinHash?: string | null;
  credentialOrgId?: string;
  revokedAt?: Date | null;
  rotatedAt?: Date | null;
  overrides?: { permission: string; effect: "allow" | "deny" }[];
}): {
  deps: EmployeeLoginDeps;
  sessions: Map<string, {
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    tokenHash: string;
    issuedAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
  }>;
  seatDevices: DeviceSeatInput[];
} {
  const sessions = new Map<string, {
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    tokenHash: string;
    issuedAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
  }>();
  const seatDevices: DeviceSeatInput[] = [
    { status: "active", licenseId: "lic-1", archivedAt: null },
  ];
  const employee = opts.employee === undefined ? activeEmployee() : opts.employee;
  const deps: EmployeeLoginDeps = {
    // EMP.DEVICE.1: these EMP.1b.2 scenarios run on an assigned device.
    isEmployeeAssignedToDevice: async () => true,
    findEmployeeById: async (id) =>
      employee && employee.id === id ? employee : null,
    findCredential: async (id) => {
      if (!employee || employee.id !== id) return null;
      if (opts.pinHash === null) {
        return {
          employeeId: id,
          orgId: opts.credentialOrgId ?? employee.orgId,
          pinHash: null,
          revokedAt: opts.revokedAt ?? null,
          rotatedAt: opts.rotatedAt ?? null,
        };
      }
      if (opts.pinHash === undefined) return null;
      return {
        employeeId: id,
        orgId: opts.credentialOrgId ?? employee.orgId,
        pinHash: opts.pinHash,
        revokedAt: opts.revokedAt ?? null,
        rotatedAt: opts.rotatedAt ?? null,
      };
    },
    listOverrides: async () => opts.overrides ?? [],
    createSession: async (input) => {
      // Login must not touch seats.
      expect(countSeatOccupyingDevicesForLicense(seatDevices, "lic-1")).toBe(1);
      sessions.set(input.id, {
        id: input.id,
        orgId: input.orgId,
        employeeId: input.employeeId,
        deviceId: input.deviceId,
        tokenHash: input.tokenHash,
        issuedAt: input.issuedAt,
        expiresAt: input.expiresAt,
        revokedAt: null,
      });
      return { id: input.id };
    },
    revokeActiveSessionsOnDevice: async ({ orgId, deviceId, reason }) => {
      for (const s of sessions.values()) {
        if (s.orgId === orgId && s.deviceId === deviceId && !s.revokedAt) {
          s.revokedAt = new Date();
          void reason;
        }
      }
    },
  };
  return { deps, sessions, seatDevices };
}

function authDepsFromSessions(
  sessions: Map<string, {
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    tokenHash: string;
    issuedAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
  }>,
  employee = activeEmployee(),
  credential?: {
    pinHash: string | null;
    revokedAt: Date | null;
    rotatedAt: Date | null;
  },
  overrides: { permission: string; effect: "allow" | "deny" }[] = [],
  deviceOk: boolean = true,
): EmployeeAuthMiddlewareDeps {
  return {
    findSessionById: async (id) => sessions.get(id) ?? null,
    findEmployeeById: async (id) => (employee.id === id ? employee : null),
    findCredential: async (id) => {
      if (employee.id !== id) return null;
      return {
        employeeId: id,
        orgId: employee.orgId,
        pinHash: credential?.pinHash ?? "x",
        revokedAt: credential?.revokedAt ?? null,
        rotatedAt: credential?.rotatedAt ?? null,
      };
    },
    listOverrides: async () => overrides,
    isEmployeeAssignedToDevice: async () => true,
    assertDeviceStillAuthorized: async () =>
      deviceOk
        ? { ok: true }
        : { ok: false, statusCode: 403, message: "Device unauthorized." },
  };
}

describe("EMP.1b.2 PIN policy", () => {
  it("EMP.PIN.1: accepts exactly 4 digits and rejects oversized / non-numeric", () => {
    expect(validateEmployeePinInput("1234").ok).toBe(true);
    expect(validateEmployeePinInput("0000").ok).toBe(true);
    expect(validateEmployeePinInput("123")).toEqual({ ok: false, reason: "too_short" });
    expect(validateEmployeePinInput("12345")).toEqual({ ok: false, reason: "too_long" });
    expect(validateEmployeePinInput("12345678")).toEqual({ ok: false, reason: "too_long" });
    expect(validateEmployeePinInput("12a4")).toEqual({ ok: false, reason: "non_numeric" });
    expect(validateEmployeePinInput(" 1234")).toEqual({ ok: false, reason: "non_numeric" });
    expect(validateEmployeePinInput("12").ok).toBe(false);
    expect(validateEmployeePinInput("12ab").ok).toBe(false);
    expect(validateEmployeePinInput("1".repeat(40)).ok).toBe(false);
  });
});

describe("EMP.1b.2 loginEmployeeWithPin", () => {
  beforeEach(() => {
    _resetEmployeeAuthRateLimitForTests();
  });

  it("1. accepts correct employee PIN and issues session", async () => {
    const pinHash = await makePinHash("4242");
    const { deps, sessions, seatDevices } = createMemoryLoginDeps({ pinHash });
    const before = countSeatOccupyingDevicesForLicense(seatDevices, "lic-1");
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "4242",
      },
      deps,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token).toBeTruthy();
    expect(result.sessionId).toBeTruthy();
    expect(sessions.has(result.sessionId)).toBe(true);
    expect(publicEmployeeHasCredentialFields(result.employee as unknown as Record<string, unknown>)).toBe(false);
    expect(JSON.stringify(result)).not.toContain(pinHash);
    expect(JSON.stringify(result)).not.toContain("4242");
    expect(countSeatOccupyingDevicesForLicense(seatDevices, "lic-1")).toBe(before);
  });

  it("2. rejects incorrect PIN", async () => {
    const pinHash = await makePinHash("4242");
    const { deps } = createMemoryLoginDeps({ pinHash });
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "9999",
      },
      deps,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("AUTH_FAILED");
    expect(JSON.stringify(result)).not.toMatch(/9999|4242/);
  });

  it("EMP.PIN.1: a legacy longer PIN is refused generically and the stored credential is left untouched", async () => {
    const pinHash = await makePinHash("482917");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    for (const pin of ["482917", "4829"]) {
      const result = await loginEmployeeWithPin(
        {
          device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
          employeeId: EMP,
          pin,
        },
        deps,
      );
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.code).toBe("AUTH_FAILED");
      expect(JSON.stringify(result)).not.toMatch(/482917|4829/);
    }
    expect(sessions.size).toBe(0);
    // Not truncated or rewritten: only an owner PIN reset replaces it.
    expect(await verifyEmployeePin("482917", pinHash)).toBe(true);
  });

  it("3. rejects unknown employee", async () => {
    const { deps } = createMemoryLoginDeps({ employee: null, pinHash: "x" });
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP_B,
        pin: "1234",
      },
      deps,
    );
    expect(result.ok).toBe(false);
  });

  it("4. rejects inactive employee", async () => {
    const pinHash = await makePinHash("1234");
    const { deps } = createMemoryLoginDeps({
      employee: activeEmployee({ status: "inactive", deactivatedAt: NOW }),
      pinHash,
    });
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "1234",
      },
      deps,
    );
    expect(result.ok).toBe(false);
  });

  it("5. rejects missing credentials", async () => {
    const { deps } = createMemoryLoginDeps({ pinHash: undefined });
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "1234",
      },
      deps,
    );
    expect(result.ok).toBe(false);
  });

  it("6. rejects cross-organization employee", async () => {
    const pinHash = await makePinHash("1234");
    const { deps } = createMemoryLoginDeps({
      employee: activeEmployee({ orgId: ORG_B }),
      pinHash,
    });
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "1234",
      },
      deps,
    );
    expect(result.ok).toBe(false);
  });

  it("11. successful session issuance binds device+org", async () => {
    const pinHash = await makePinHash("5555");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    const result = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "5555",
      },
      deps,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const s = sessions.get(result.sessionId)!;
    expect(s.deviceId).toBe(DEVICE);
    expect(s.orgId).toBe(ORG);
    const decoded = decodeEmployeeSessionToken(result.token);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.payload.typ).toBe(EMPLOYEE_SESSION_TYP);
    expect(decoded.payload.deviceId).toBe(DEVICE);
  });
});

describe("EMP.1b.2 session validation & middleware", () => {
  beforeEach(() => {
    _resetEmployeeAuthRateLimitForTests();
  });

  it("12. session expiration fails closed", () => {
    const result = validateEmployeeSessionState({
      session: {
        id: "s1",
        orgId: ORG,
        employeeId: EMP,
        deviceId: DEVICE,
        issuedAt: new Date(NOW.getTime() - 3600_000),
        expiresAt: new Date(NOW.getTime() - 1000),
        revokedAt: null,
        tokenHash: "abc",
      },
      employee: activeEmployee(),
      expectedOrgId: ORG,
      expectedDeviceId: DEVICE,
      tokenHash: "abc",
      now: NOW,
    });
    expect(result).toEqual({ ok: false, reason: "expired" });
  });

  it("13. explicit revocation fails closed", () => {
    const result = validateEmployeeSessionState({
      session: {
        id: "s1",
        orgId: ORG,
        employeeId: EMP,
        deviceId: DEVICE,
        issuedAt: NOW,
        expiresAt: new Date(NOW.getTime() + 3600_000),
        revokedAt: NOW,
        tokenHash: "abc",
      },
      employee: activeEmployee(),
      expectedOrgId: ORG,
      expectedDeviceId: DEVICE,
      tokenHash: "abc",
      now: NOW,
    });
    expect(result).toEqual({ ok: false, reason: "revoked" });
  });

  it("14. session replay on another device is denied", async () => {
    const pinHash = await makePinHash("1212");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    const login = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "1212",
      },
      deps,
    );
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    const auth = await authorizeEmployeeSession(
      {
        bearerToken: login.token,
        deviceOrgId: ORG,
        deviceId: DEVICE_B,
      },
      authDepsFromSessions(sessions, activeEmployee(), { pinHash, revokedAt: null, rotatedAt: null }),
    );
    expect(auth.ok).toBe(false);
    if (auth.ok) return;
    expect(auth.code).toBe("SESSION_DEVICE_MISMATCH");
  });

  it("15. cross-organization session replay is denied", async () => {
    const pinHash = await makePinHash("1212");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    const login = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "1212",
      },
      deps,
    );
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    const auth = await authorizeEmployeeSession(
      {
        bearerToken: login.token,
        deviceOrgId: ORG_B,
        deviceId: DEVICE,
      },
      authDepsFromSessions(sessions),
    );
    expect(auth.ok).toBe(false);
  });

  it("16. logout-style revocation invalidates subsequent auth", async () => {
    const pinHash = await makePinHash("3434");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    const login = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "3434",
      },
      deps,
    );
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    const s = sessions.get(login.sessionId)!;
    s.revokedAt = new Date();
    const auth = await authorizeEmployeeSession(
      {
        bearerToken: login.token,
        deviceOrgId: ORG,
        deviceId: DEVICE,
      },
      authDepsFromSessions(sessions, activeEmployee(), {
        pinHash,
        revokedAt: null,
        rotatedAt: null,
      }),
    );
    expect(auth.ok).toBe(false);
  });

  it("17. employee deactivation invalidates access", async () => {
    const pinHash = await makePinHash("3434");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    const login = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "3434",
      },
      deps,
    );
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    const inactive = activeEmployee({ status: "inactive", deactivatedAt: new Date() });
    const auth = await authorizeEmployeeSession(
      {
        bearerToken: login.token,
        deviceOrgId: ORG,
        deviceId: DEVICE,
      },
      authDepsFromSessions(sessions, inactive, {
        pinHash,
        revokedAt: null,
        rotatedAt: null,
      }),
    );
    expect(auth.ok).toBe(false);
  });

  it("18. credential rotation after issue invalidates session", async () => {
    const pinHash = await makePinHash("3434");
    const { deps, sessions } = createMemoryLoginDeps({ pinHash });
    const login = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "3434",
      },
      deps,
    );
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    const rotatedAt = new Date(Date.now() + 60_000);
    const auth = await authorizeEmployeeSession(
      {
        bearerToken: login.token,
        deviceOrgId: ORG,
        deviceId: DEVICE,
      },
      authDepsFromSessions(sessions, activeEmployee(), {
        pinHash,
        revokedAt: null,
        rotatedAt,
      }),
    );
    expect(auth.ok).toBe(false);
  });

  it("19. permission revocation affects subsequent checks", async () => {
    const pinHash = await makePinHash("3434");
    const { deps, sessions } = createMemoryLoginDeps({
      pinHash,
      overrides: [{ permission: "refunds.partial", effect: "allow" }],
    });
    const login = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "3434",
      },
      deps,
    );
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    expect(login.permissions).toContain("refunds.partial");

    const denied = await authorizeEmployeeSession(
      {
        bearerToken: login.token,
        deviceOrgId: ORG,
        deviceId: DEVICE,
        requiredPermission: "refunds.partial",
      },
      authDepsFromSessions(
        sessions,
        activeEmployee(),
        { pinHash, revokedAt: null, rotatedAt: null },
        [{ permission: "refunds.partial", effect: "deny" }],
      ),
    );
    expect(denied.ok).toBe(false);
    if (denied.ok) return;
    expect(denied.code).toBe("PERMISSION_DENIED");
  });

  it("20. unknown permission denied (fail closed)", () => {
    expect(isEmployeePermission("totally.unknown")).toBe(false);
    const r = resolveEmployeePermission({
      orgId: ORG,
      employeeOrgId: ORG,
      role: "ADMIN",
      status: "active",
      permission: "totally.unknown" as never,
      overrides: [],
    });
    expect(r.allowed).toBe(false);
  });

  it("26. device authentication alone does not grant employee permissions", async () => {
    const auth = await authorizeEmployeeSession(
      {
        bearerToken: null,
        deviceOrgId: ORG,
        deviceId: DEVICE,
        requiredPermission: "sales.create",
      },
      authDepsFromSessions(new Map()),
    );
    expect(auth.ok).toBe(false);
  });
});

describe("EMP.1b.2 brute-force protection", () => {
  beforeEach(() => {
    _resetEmployeeAuthRateLimitForTests();
  });

  it("21. locks after repeated failures", () => {
    for (let i = 0; i < EMPLOYEE_AUTH_MAX_FAILURES; i++) {
      recordEmployeeAuthFailure({
        orgId: ORG,
        employeeId: EMP,
        deviceId: DEVICE,
      });
    }
    const check = checkEmployeeAuthRateLimit({
      orgId: ORG,
      employeeId: EMP,
      deviceId: DEVICE,
    });
    expect(check.allowed).toBe(false);
  });

  it(
    "22. concurrent failed PIN attempts accumulate safely",
    async () => {
      // Sync counter path (no bcrypt) — proves interleaving-safe increments.
      const orgId = ORG;
      const employeeId = "concurrent-emp-0000-0000-000000000001";
      const deviceId = "concurrent-dev-0000-0000-000000000001";
      await Promise.all(
        Array.from({ length: EMPLOYEE_AUTH_MAX_FAILURES }, async () => {
          recordEmployeeAuthFailure({ orgId, employeeId, deviceId });
        }),
      );
      const check = checkEmployeeAuthRateLimit({ orgId, employeeId, deviceId });
      expect(check.allowed).toBe(false);

      const pinHash = await makePinHash("7777");
      const { deps } = createMemoryLoginDeps({
        employee: activeEmployee({ id: employeeId }),
        pinHash,
      });
      const blocked = await loginEmployeeWithPin(
        {
          device: { orgId, deviceId, licenseId: "lic-1" },
          employeeId,
          pin: "7777",
        },
        deps,
      );
      expect(blocked.ok).toBe(false);
      if (blocked.ok) return;
      expect(blocked.code).toBe("RATE_LIMITED");
    },
    20_000,
  );
});

describe("EMP.1b.2 token isolation", () => {
  it("23. employee token rejected by Portal authorization", () => {
    const signed = signEmployeeSessionToken({
      sessionId: "11111111-1111-4111-8111-111111111111",
      orgId: ORG,
      employeeId: EMP,
      deviceId: DEVICE,
    });
    expect(() => verifyPortalToken(signed.token)).toThrow();
    const portal = signPortalToken({ customerId: CUSTOMER, orgId: ORG });
    expect(verifyPortalToken(portal).customerId).toBe(CUSTOMER);
  });

  it("24. employee token rejected by platform administrator authorization", () => {
    const signed = signEmployeeSessionToken({
      sessionId: "11111111-1111-4111-8111-111111111111",
      orgId: ORG,
      employeeId: EMP,
      deviceId: DEVICE,
    });
    expect(() => verifyAdminToken(signed.token)).toThrow();
    const admin = signAdminToken({
      adminUserId: "admin-1",
      email: "admin@example.com",
      role: "superadmin",
      pwv: adminPasswordFingerprint("x"),
    });
    expect(verifyAdminToken(admin).adminUserId).toBe("admin-1");
  });

  it("25. employee token rejected as refund/catalog grant", () => {
    const signed = signEmployeeSessionToken({
      sessionId: "11111111-1111-4111-8111-111111111111",
      orgId: ORG,
      employeeId: EMP,
      deviceId: DEVICE,
    });
    expect(verifyRefundGrant(signed.token).ok).toBe(false);
    expect(verifyCatalogGrant(signed.token).ok).toBe(false);
    expect(
      verifyRefundGrant(
        signRefundGrant({
          customerId: CUSTOMER,
          orgId: ORG,
          deviceId: DEVICE,
        }).token,
      ).ok,
    ).toBe(true);
    expect(
      verifyCatalogGrant(
        signCatalogGrant({
          customerId: CUSTOMER,
          orgId: ORG,
          deviceId: DEVICE,
        }).token,
      ).ok,
    ).toBe(true);
  });

  it("portal/admin/refund tokens are not employee sessions", () => {
    expect(
      decodeEmployeeSessionToken(
        signPortalToken({ customerId: CUSTOMER, orgId: ORG }),
      ).ok,
    ).toBe(false);
    expect(
      decodeEmployeeSessionToken(
        signRefundGrant({
          customerId: CUSTOMER,
          orgId: ORG,
          deviceId: DEVICE,
        }).token,
      ).ok,
    ).toBe(false);
    const forged = jwt.sign(
      {
        typ: "pos_refund_grant",
        sid: "x",
        orgId: ORG,
        employeeId: EMP,
        deviceId: DEVICE,
      },
      env.JWT_SECRET,
      { audience: "caisty-pos-employee", issuer: "caisty-cloud" },
    );
    expect(decodeEmployeeSessionToken(forged).ok).toBe(false);
  });
});

describe("EMP.1b.2 licensing compatibility", () => {
  beforeEach(() => {
    _resetEmployeeAuthRateLimitForTests();
  });

  it("employee login/switch/logout do not consume or release seats", async () => {
    expect(maxDevicesForPlan("starter")).toBe(1);
    expect(maxDevicesForPlan("pro")).toBe(3);
    expect(maxDevicesForPlan("business")).toBe(5);

    const seats: DeviceSeatInput[] = [
      { status: "active", licenseId: "lic-pro", archivedAt: null },
      { status: "active", licenseId: "lic-pro", archivedAt: null },
      { status: "active", licenseId: "lic-pro", archivedAt: null },
    ];
    expect(countSeatOccupyingDevicesForLicense(seats, "lic-pro")).toBe(3);

    const seatEmp = "seat-emp0-0000-4000-8000-000000000001";
    const seatDev = "seat-dev0-0000-4000-8000-000000000001";
    const pinHash = await makePinHash("8888");
    const { deps, sessions } = createMemoryLoginDeps({
      employee: activeEmployee({ id: seatEmp }),
      pinHash,
    });
    const loginA = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: seatDev, licenseId: "lic-pro" },
        employeeId: seatEmp,
        pin: "8888",
      },
      deps,
    );
    expect(loginA.ok).toBe(true);
    expect(countSeatOccupyingDevicesForLicense(seats, "lic-pro")).toBe(3);

    // Switch employee on same device (revokes prior session via dep).
    const loginB = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: seatDev, licenseId: "lic-pro" },
        employeeId: seatEmp,
        pin: "8888",
      },
      deps,
    );
    expect(loginB.ok).toBe(true);
    if (loginA.ok) {
      expect(sessions.get(loginA.sessionId)?.revokedAt).not.toBeNull();
    }
    expect(countSeatOccupyingDevicesForLicense(seats, "lic-pro")).toBe(3);

    if (loginB.ok) {
      sessions.get(loginB.sessionId)!.revokedAt = new Date();
    }
    expect(countSeatOccupyingDevicesForLicense(seats, "lic-pro")).toBe(3);
  });

  it("one employee can authenticate on multiple already-authorized devices", async () => {
    const multiEmp = "multi-emp-0000-4000-8000-000000000001";
    const pinHash = await makePinHash("9999");
    const { deps, sessions } = createMemoryLoginDeps({
      employee: activeEmployee({ id: multiEmp }),
      pinHash,
    });
    const a = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: multiEmp,
        pin: "9999",
      },
      deps,
    );
    const b = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE_B, licenseId: "lic-1" },
        employeeId: multiEmp,
        pin: "9999",
      },
      deps,
    );
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(sessions.get(a.sessionId)?.deviceId).toBe(DEVICE);
    expect(sessions.get(b.sessionId)?.deviceId).toBe(DEVICE_B);
  });

  it("27–28 public responses exclude hashes; errors exclude PIN secrets", async () => {
    const pinHash = await makePinHash("1357");
    const pub = toPublicEmployee({
      ...activeEmployee(),
      pinHash,
      pinAlgorithm: "bcrypt",
    });
    expect(pub).toBeTruthy();
    expect(publicEmployeeHasCredentialFields(pub as unknown as Record<string, unknown>)).toBe(
      false,
    );
    const { deps } = createMemoryLoginDeps({ pinHash });
    const fail = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic-1" },
        employeeId: EMP,
        pin: "0000",
      },
      deps,
    );
    expect(JSON.stringify(fail)).not.toContain("1357");
    expect(JSON.stringify(fail)).not.toContain(pinHash);
    expect(JSON.stringify(fail)).not.toContain("0000");
  });

  it("bearer token hash must match stored session hash", () => {
    const signed = signEmployeeSessionToken({
      sessionId: "11111111-1111-4111-8111-111111111111",
      orgId: ORG,
      employeeId: EMP,
      deviceId: DEVICE,
    });
    expect(hashEmployeeSessionBearer(signed.token)).toBe(signed.tokenHash);
    expect(
      validateEmployeeSessionState({
        session: {
          id: "11111111-1111-4111-8111-111111111111",
          orgId: ORG,
          employeeId: EMP,
          deviceId: DEVICE,
          issuedAt: new Date(),
          expiresAt: signed.expiresAt,
          revokedAt: null,
          tokenHash: signed.tokenHash,
        },
        employee: activeEmployee(),
        expectedOrgId: ORG,
        expectedDeviceId: DEVICE,
        tokenHash: "deadbeef",
      }).ok,
    ).toBe(false);
  });
});
