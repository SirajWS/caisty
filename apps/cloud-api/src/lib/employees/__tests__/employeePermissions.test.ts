import { describe, expect, it } from "vitest";

import {
  defaultPermissionsForRole,
  deviceAuthImpliesEmployeePermission,
  isEmployeePermission,
  isOverridableEmployeePermission,
  licenseImpliesEmployeePermission,
  resolveEmployeePermission,
} from "../employeePermissions.js";
import {
  employeeRoleGrantsPlatformAdmin,
  isEmployeeRole,
  parseEmployeeRole,
} from "../employeeRoles.js";
import {
  publicEmployeeHasCredentialFields,
  toPublicEmployee,
} from "../employeePublic.js";
import {
  hashEmployeePin,
  toCredentialPublicMeta,
  verifyEmployeePin,
} from "../employeeCredentials.js";

const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

describe("EMP.1b.1 employee roles", () => {
  it("accepts valid roles", () => {
    expect(isEmployeeRole("CASHIER")).toBe(true);
    expect(isEmployeeRole("MANAGER")).toBe(true);
    expect(isEmployeeRole("ADMIN")).toBe(true);
    expect(parseEmployeeRole("ADMIN")).toEqual({ ok: true, role: "ADMIN" });
  });

  it("unknown roles fail closed", () => {
    expect(isEmployeeRole("SUPERUSER")).toBe(false);
    expect(isEmployeeRole("owner")).toBe(false);
    expect(parseEmployeeRole("platform_admin")).toEqual({
      ok: false,
      reason: "unknown_role",
    });
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "SUPERUSER",
        status: "active",
        permission: "sales.create",
      }).allowed,
    ).toBe(false);
  });

  it("employee ADMIN never grants platform administrator privileges", () => {
    expect(employeeRoleGrantsPlatformAdmin("ADMIN")).toBe(false);
    expect(employeeRoleGrantsPlatformAdmin("MANAGER")).toBe(false);
    expect(employeeRoleGrantsPlatformAdmin("CASHIER")).toBe(false);
  });
});

describe("EMP.1b.1 default permission matrix", () => {
  it("CASHIER defaults: sales, receipts, daily reports; no refunds", () => {
    const p = defaultPermissionsForRole("CASHIER");
    expect(p.has("sales.create")).toBe(true);
    expect(p.has("receipts.read")).toBe(true);
    expect(p.has("receipts.reprint")).toBe(true);
    expect(p.has("reports.daily.read")).toBe(true);
    expect(p.has("refunds.partial")).toBe(false);
    expect(p.has("refunds.full")).toBe(false);
    expect(p.has("orders.cancel_unpaid")).toBe(false);
    expect(p.has("reports.organization.read")).toBe(false);
    expect(p.has("employees.manage")).toBe(false);
  });

  it("MANAGER defaults include refunds, products, inventory, org reports", () => {
    const p = defaultPermissionsForRole("MANAGER");
    expect(p.has("refunds.partial")).toBe(true);
    expect(p.has("refunds.full")).toBe(true);
    expect(p.has("orders.cancel_unpaid")).toBe(true);
    expect(p.has("products.manage")).toBe(true);
    expect(p.has("inventory.manage")).toBe(true);
    expect(p.has("reports.organization.read")).toBe(true);
    expect(p.has("employees.manage")).toBe(false);
    expect(p.has("permissions.manage")).toBe(false);
  });

  it("ADMIN defaults include employee and permission management", () => {
    const p = defaultPermissionsForRole("ADMIN");
    expect(p.has("employees.manage")).toBe(true);
    expect(p.has("permissions.manage")).toBe(true);
    expect(p.has("system.manage")).toBe(true);
  });

  it("cashier refund permissions are disabled by default via resolution", () => {
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "CASHIER",
        status: "active",
        permission: "refunds.partial",
      }),
    ).toMatchObject({ allowed: false, reason: "denied_role_default" });
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "CASHIER",
        status: "active",
        permission: "refunds.full",
      }).allowed,
    ).toBe(false);
  });
});

describe("EMP.1b.1 permission overrides", () => {
  it("allows authorized refund exceptions for cashiers", () => {
    const result = resolveEmployeePermission({
      orgId: ORG,
      employeeOrgId: ORG,
      role: "CASHIER",
      status: "active",
      permission: "refunds.partial",
      overrides: [{ permission: "refunds.partial", effect: "allow" }],
    });
    expect(result).toEqual({ allowed: true, reason: "allowed_override" });
  });

  it("honors explicit denials over role defaults", () => {
    const result = resolveEmployeePermission({
      orgId: ORG,
      employeeOrgId: ORG,
      role: "MANAGER",
      status: "active",
      permission: "refunds.full",
      overrides: [{ permission: "refunds.full", effect: "deny" }],
    });
    expect(result).toEqual({ allowed: false, reason: "denied_override" });
  });

  it("denies unknown permissions", () => {
    expect(isEmployeePermission("platform.wipe")).toBe(false);
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "ADMIN",
        status: "active",
        permission: "platform.wipe",
      }),
    ).toMatchObject({ allowed: false, reason: "denied_unknown_permission" });
  });

  it("denies inactive employees even with overrides", () => {
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "ADMIN",
        status: "inactive",
        permission: "sales.create",
        overrides: [{ permission: "sales.create", effect: "allow" }],
      }),
    ).toMatchObject({ allowed: false, reason: "denied_inactive" });
  });

  it("denies cross-organization access", () => {
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: OTHER,
        role: "ADMIN",
        status: "active",
        permission: "sales.create",
      }),
    ).toMatchObject({ allowed: false, reason: "denied_cross_organization" });
  });

  it("rejects non-overridable privilege escalation via allow override", () => {
    expect(isOverridableEmployeePermission("permissions.manage")).toBe(false);
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "CASHIER",
        status: "active",
        permission: "permissions.manage",
        overrides: [{ permission: "permissions.manage", effect: "allow" }],
      }),
    ).toMatchObject({ allowed: false, reason: "denied_not_overridable" });
  });

  it("blocks self-assignment escalation for locked permissions when actor present", () => {
    expect(
      resolveEmployeePermission({
        orgId: ORG,
        employeeOrgId: ORG,
        role: "MANAGER",
        status: "active",
        permission: "employees.manage",
        overrides: [{ permission: "employees.manage", effect: "allow" }],
        actor: {
          employeeId: "emp-1",
          targetEmployeeId: "emp-1",
          role: "MANAGER",
        },
      }).allowed,
    ).toBe(false);
  });

  it("does not imply employee auth from device or license", () => {
    expect(deviceAuthImpliesEmployeePermission()).toBe(false);
    expect(licenseImpliesEmployeePermission()).toBe(false);
  });
});

describe("EMP.1b.1 public employee + credentials", () => {
  it("excludes credential metadata from public employee objects", () => {
    const pub = toPublicEmployee({
      id: "e1",
      orgId: ORG,
      displayName: "Ada",
      role: "CASHIER",
      status: "active",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      deactivatedAt: null,
      pinHash: "$2a$12$secret",
      pinAlgorithm: "bcrypt",
    });
    expect(pub).not.toBeNull();
    expect(publicEmployeeHasCredentialFields(pub as unknown as Record<string, unknown>)).toBe(
      false,
    );
    expect(JSON.stringify(pub)).not.toContain("pinHash");
    expect(JSON.stringify(pub)).not.toContain("$2a$");
  });

  it("credential public meta never includes the hash", async () => {
    const { pinHash } = await hashEmployeePin("482917");
    expect(pinHash.startsWith("$2")).toBe(true);
    expect(await verifyEmployeePin("482917", pinHash)).toBe(true);
    expect(await verifyEmployeePin("000000", pinHash)).toBe(false);
    const meta = toCredentialPublicMeta({
      pinHash,
      pinAlgorithm: "bcrypt",
      rotatedAt: null,
      revokedAt: null,
    });
    expect(meta.hasPin).toBe(true);
    expect(JSON.stringify(meta)).not.toContain(pinHash);
  });
});
