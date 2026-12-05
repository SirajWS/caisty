import { describe, expect, it } from "vitest";

import {
  EMPLOYEE_PERMISSIONS,
  OVERRIDABLE_EMPLOYEE_PERMISSIONS,
  ROLE_LOCKED_EMPLOYEE_PERMISSIONS,
  defaultPermissionsForRole,
} from "../employeePermissions.js";
import { describeRoleDefaults } from "../employeeRoleOverview.js";

describe("EMP.1f.CLEANUP.1 role defaults overview", () => {
  const overview = describeRoleDefaults();

  it("lists CASHIER, MANAGER and ADMIN with every registry permission", () => {
    expect(overview.roles).toEqual(["CASHIER", "MANAGER", "ADMIN"]);
    expect(overview.permissions).toEqual([...EMPLOYEE_PERMISSIONS]);
    for (const role of overview.roles) {
      expect(overview.defaults[role].map((p) => p.permission)).toEqual([...EMPLOYEE_PERMISSIONS]);
    }
  });

  it("mirrors defaultPermissionsForRole exactly (no second model)", () => {
    for (const role of overview.roles) {
      const granted = defaultPermissionsForRole(role);
      for (const p of overview.defaults[role]) {
        expect(p.allowed, `${role} ${p.permission}`).toBe(granted.has(p.permission));
      }
    }
  });

  it("marks overridable and role-locked permissions from the registry", () => {
    const row = (permission: string) => overview.defaults.MANAGER.find((p) => p.permission === permission)!;
    for (const permission of OVERRIDABLE_EMPLOYEE_PERMISSIONS) {
      expect(row(permission).overridable).toBe(true);
      expect(row(permission).roleLocked).toBe(false);
    }
    for (const permission of ROLE_LOCKED_EMPLOYEE_PERMISSIONS) {
      expect(row(permission).overridable).toBe(false);
      expect(row(permission).roleLocked).toBe(true);
      expect(overview.defaults.CASHIER.find((p) => p.permission === permission)!.allowed).toBe(false);
      expect(overview.defaults.MANAGER.find((p) => p.permission === permission)!.allowed).toBe(false);
      expect(overview.defaults.ADMIN.find((p) => p.permission === permission)!.allowed).toBe(true);
    }
  });

  it("returns fresh objects, so callers cannot mutate the registry", () => {
    overview.defaults.CASHIER[0].allowed = !overview.defaults.CASHIER[0].allowed;
    overview.roles.push("ADMIN");
    const again = describeRoleDefaults();
    expect(again.roles).toEqual(["CASHIER", "MANAGER", "ADMIN"]);
    expect(again.defaults.CASHIER[0].allowed).toBe(defaultPermissionsForRole("CASHIER").has(again.defaults.CASHIER[0].permission));
  });
});
