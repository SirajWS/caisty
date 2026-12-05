import { describe, expect, it } from "vitest";

import {
  describeEmployeePermissions,
  diffEmployeePermissionOverrides,
  EMPLOYEE_PERMISSIONS,
  OVERRIDABLE_EMPLOYEE_PERMISSIONS,
} from "../employeePermissions.js";

const ORG = "org-1";

describe("EMP.PORTAL.2 describeEmployeePermissions", () => {
  it("lists every registry permission with role default, override, effect and eligibility", () => {
    const list = describeEmployeePermissions({ orgId: ORG, role: "CASHIER", status: "active", overrides: [] });
    expect(list.map((p) => p.permission)).toEqual([...EMPLOYEE_PERMISSIONS]);
    expect(list.filter((p) => p.overridable).map((p) => p.permission).sort()).toEqual(
      [...OVERRIDABLE_EMPLOYEE_PERMISSIONS].sort(),
    );
    const reprint = list.find((p) => p.permission === "receipts.reprint");
    expect(reprint).toEqual({ permission: "receipts.reprint", roleDefault: true, override: null, effective: true, overridable: true });
  });

  it("applies Allow and Deny overrides through the authoritative resolver", () => {
    const list = describeEmployeePermissions({
      orgId: ORG,
      role: "CASHIER",
      status: "active",
      overrides: [
        { permission: "refunds.partial", effect: "allow" },
        { permission: "receipts.reprint", effect: "deny" },
      ],
    });
    expect(list.find((p) => p.permission === "refunds.partial")).toMatchObject({ roleDefault: false, override: "allow", effective: true });
    expect(list.find((p) => p.permission === "receipts.reprint")).toMatchObject({ roleDefault: true, override: "deny", effective: false });
  });

  it("never makes role-locked permissions effective via an override", () => {
    const list = describeEmployeePermissions({
      orgId: ORG,
      role: "MANAGER",
      status: "active",
      overrides: [{ permission: "employees.manage", effect: "allow" }],
    });
    expect(list.find((p) => p.permission === "employees.manage")).toMatchObject({ overridable: false, effective: false });
  });

  it("reports nothing effective for an inactive employee", () => {
    const list = describeEmployeePermissions({ orgId: ORG, role: "ADMIN", status: "inactive", overrides: [] });
    expect(list.some((p) => p.effective)).toBe(false);
    expect(list.find((p) => p.permission === "system.manage")?.roleDefault).toBe(true);
  });
});

describe("EMP.PORTAL.2 diffEmployeePermissionOverrides", () => {
  it("returns exact before/after changes sorted by permission", () => {
    expect(
      diffEmployeePermissionOverrides(
        [
          { permission: "refunds.full", effect: "deny" },
          { permission: "orders.cancel_unpaid", effect: "allow" },
        ],
        [
          { permission: "refunds.full", effect: "allow" },
          { permission: "shifts.manage", effect: "deny" },
        ],
      ),
    ).toEqual([
      { permission: "orders.cancel_unpaid", from: "allow", to: "default" },
      { permission: "refunds.full", from: "deny", to: "allow" },
      { permission: "shifts.manage", from: "default", to: "deny" },
    ]);
  });

  it("is empty when nothing changes", () => {
    const same = [{ permission: "refunds.full", effect: "deny" as const }];
    expect(diffEmployeePermissionOverrides(same, [...same])).toEqual([]);
  });
});
