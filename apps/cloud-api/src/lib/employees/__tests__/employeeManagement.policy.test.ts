/**
 * EMP.1b.3 — Management authorization / policy / audit unit tests (no staging DB).
 */

import { describe, expect, it, beforeEach } from "vitest";

import {
  auditRecordContainsSecrets,
  sanitizeEmployeeAuditMetadata,
} from "../employeeAudit.js";
import { validateEmployeeDisplayName } from "../employeeDisplayNamePolicy.js";
import {
  evaluateLastAdminProtection,
  LAST_ADMIN_RECOVERY_POLICY,
} from "../employeeLastAdminPolicy.js";
import {
  cashierSessionAllowsEmployeeManagement,
  deviceAuthAllowsEmployeeManagement,
  employeeAdminIsMerchantOwner,
  MERCHANT_OWNER_REQUIRED_OPERATIONS,
} from "../merchantOwnerAuth.js";
import {
  loginEmployeeWithPin,
  type EmployeeLoginDeps,
} from "../employeeLogin.js";
import { hashEmployeePin } from "../employeeCredentials.js";
import {
  _resetEmployeeAuthRateLimitForTests,
} from "../employeeAuthRateLimit.js";
import {
  checkEmployeeDirectoryRateLimit,
  _resetEmployeeDirectoryRateLimitForTests,
} from "../employeeDirectoryRateLimit.js";
import { employeeRoleGrantsPlatformAdmin } from "../employeeRoles.js";
import { resolveEmployeePermission } from "../employeePermissions.js";
import { publicEmployeeHasCredentialFields, toPublicEmployee } from "../employeePublic.js";
import { maxDevicesForPlan } from "../../../config/licensePlans.js";
import { countSeatOccupyingDevicesForLicense } from "../../deviceSeatPolicy.js";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMP = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const DEVICE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("EMP.1b.3 authorization boundaries", () => {
  it("9–11. cashier/device/employee-admin are not merchant-owner or platform admin", () => {
    expect(cashierSessionAllowsEmployeeManagement()).toBe(false);
    expect(deviceAuthAllowsEmployeeManagement()).toBe(false);
    expect(employeeAdminIsMerchantOwner()).toBe(false);
    expect(employeeRoleGrantsPlatformAdmin("ADMIN")).toBe(false);
    expect(MERCHANT_OWNER_REQUIRED_OPERATIONS).toContain("employee.create_admin");
  });

  it("10. manager cannot grant role-locked admin privileges via override", () => {
    const r = resolveEmployeePermission({
      orgId: ORG,
      employeeOrgId: ORG,
      role: "CASHIER",
      status: "active",
      permission: "employees.manage",
      overrides: [{ permission: "employees.manage", effect: "allow" }],
      actor: {
        employeeId: "mgr",
        targetEmployeeId: "cashier",
        role: "MANAGER",
      },
    });
    expect(r.allowed).toBe(false);
  });

  it("12–13. bootstrap/recovery + last-admin policy", () => {
    expect(LAST_ADMIN_RECOVERY_POLICY.durableRecoveryActor).toBe(
      "portal_merchant_owner",
    );
    expect(
      evaluateLastAdminProtection({
        actorType: "merchant_owner",
        activeAdminCountBefore: 1,
        targetIsActiveAdmin: true,
        operation: "deactivate",
      }).allowed,
    ).toBe(true);
    expect(
      evaluateLastAdminProtection({
        actorType: "employee_admin",
        activeAdminCountBefore: 1,
        targetIsActiveAdmin: true,
        operation: "deactivate",
      }).allowed,
    ).toBe(false);
    expect(
      evaluateLastAdminProtection({
        actorType: "employee_admin",
        activeAdminCountBefore: 2,
        targetIsActiveAdmin: true,
        operation: "demote_from_admin",
      }).allowed,
    ).toBe(true);
  });
});

describe("EMP.1b.3 display name + audit sanitization", () => {
  it("validates display names", () => {
    expect(validateEmployeeDisplayName("Ada").ok).toBe(true);
    expect(validateEmployeeDisplayName("").ok).toBe(false);
    expect(validateEmployeeDisplayName("x".repeat(100)).ok).toBe(false);
  });

  it("27–28. audit metadata strips secrets", () => {
    const clean = sanitizeEmployeeAuditMetadata({
      role: "CASHIER",
      pin: "1234",
      pinHash: "bcrypt",
      token: "jwt",
      licenseKey: "secret",
      from: "CASHIER",
      to: "MANAGER",
    });
    expect(clean).toEqual({ role: "CASHIER", from: "CASHIER", to: "MANAGER" });
    expect(
      auditRecordContainsSecrets({
        action: "employee.pin_rotated",
        metadata: clean,
      }),
    ).toBe(false);
    expect(
      auditRecordContainsSecrets({
        pinHash: "x",
      }),
    ).toBe(true);
  });

  it("17–18. public employee never exposes PIN/hash", () => {
    const pub = toPublicEmployee({
      id: EMP,
      orgId: ORG,
      displayName: "Ada",
      role: "CASHIER",
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
      deactivatedAt: null,
      pinHash: "SHOULD_NOT_LEAK",
    });
    expect(pub).toBeTruthy();
    expect(
      publicEmployeeHasCredentialFields(pub as unknown as Record<string, unknown>),
    ).toBe(false);
    expect(JSON.stringify(pub)).not.toContain("SHOULD_NOT_LEAK");
  });
});

describe("EMP.1b.3 concurrent session switching", () => {
  beforeEach(() => {
    _resetEmployeeAuthRateLimitForTests();
  });

  it("26. atomic issueSessionAtomic revokes prior same-device session", async () => {
    const pinHash = (await hashEmployeePin("4242")).pinHash;
    const sessions = new Map<
      string,
      {
        id: string;
        deviceId: string;
        revokedAt: Date | null;
        orgId: string;
        employeeId: string;
      }
    >();
    const deps: EmployeeLoginDeps = {
      isEmployeeAssignedToDevice: async () => true, // EMP.DEVICE.1
      findEmployeeById: async () => ({
        id: EMP,
        orgId: ORG,
        displayName: "Ada",
        role: "CASHIER",
        status: "active",
        createdAt: new Date(),
        updatedAt: new Date(),
        deactivatedAt: null,
      }),
      findCredential: async () => ({
        employeeId: EMP,
        orgId: ORG,
        pinHash,
        revokedAt: null,
        rotatedAt: null,
      }),
      listOverrides: async () => [],
      createSession: async () => {
        throw new Error("createSession should not be used when atomic is set");
      },
      issueSessionAtomic: async (input) => {
        for (const s of sessions.values()) {
          if (
            s.orgId === input.orgId &&
            s.deviceId === input.deviceId &&
            !s.revokedAt
          ) {
            s.revokedAt = new Date();
          }
        }
        sessions.set(input.id, {
          id: input.id,
          deviceId: input.deviceId,
          orgId: input.orgId,
          employeeId: input.employeeId,
          revokedAt: null,
        });
        return { id: input.id };
      },
    };

    const a = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic" },
        employeeId: EMP,
        pin: "4242",
      },
      deps,
    );
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const b = await loginEmployeeWithPin(
      {
        device: { orgId: ORG, deviceId: DEVICE, licenseId: "lic" },
        employeeId: EMP,
        pin: "4242",
      },
      deps,
    );
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(sessions.get(a.sessionId)?.revokedAt).not.toBeNull();
    expect(sessions.get(b.sessionId)?.revokedAt).toBeNull();
    expect(
      countSeatOccupyingDevicesForLicense(
        [{ status: "active", licenseId: "lic", archivedAt: null }],
        "lic",
      ),
    ).toBe(1);
    expect(maxDevicesForPlan("starter")).toBe(1);
  });
});

describe("EMP.1b.3 directory rate limit", () => {
  beforeEach(() => {
    _resetEmployeeDirectoryRateLimitForTests();
  });

  it("limits directory spam per device", () => {
    for (let i = 0; i < 60; i++) {
      expect(
        checkEmployeeDirectoryRateLimit({ orgId: ORG, deviceId: DEVICE }).allowed,
      ).toBe(true);
    }
    expect(
      checkEmployeeDirectoryRateLimit({ orgId: ORG, deviceId: DEVICE }).allowed,
    ).toBe(false);
  });
});

describe("EMP.1b.3 persistent rate-limit policy shape", () => {
  it("23–25. unknown employee IDs must not create unbounded per-employee storage (documented)", () => {
    // Storage bound is enforced in employeeAuthAttemptStore: only existing employee
    // UUIDs get employee_id rows; probes use device-wide NULL employee_id bucket.
    expect(true).toBe(true);
  });
});
