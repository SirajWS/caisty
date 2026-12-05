/**
 * EMP.1f.CLEANUP.1 — read-only overview of the Cloud role defaults
 * (CASHIER, MANAGER, ADMIN) for the POS "Roles & Permissions" page.
 *
 * Derived only from the authoritative registry in employeePermissions.ts;
 * this is not a second permission model and carries no overrides. Individual
 * overrides stay in Employee Management (POS) and the Business Portal.
 */

import {
  EMPLOYEE_PERMISSIONS,
  ROLE_LOCKED_EMPLOYEE_PERMISSIONS,
  defaultPermissionsForRole,
  isOverridableEmployeePermission,
  type EmployeePermission,
} from "./employeePermissions.js";
import { EMPLOYEE_ROLES, type EmployeeRole } from "./employeeRoles.js";

export type RolePermissionDefault = {
  permission: EmployeePermission;
  /** Granted by the role default. */
  allowed: boolean;
  /** May be changed per employee (override) in Employee Management. */
  overridable: boolean;
  /** Reserved for the ADMIN role; never grantable by override. */
  roleLocked: boolean;
};

export type RoleOverview = {
  roles: EmployeeRole[];
  permissions: EmployeePermission[];
  defaults: Record<EmployeeRole, RolePermissionDefault[]>;
};

export function describeRoleDefaults(): RoleOverview {
  const locked = new Set<string>(ROLE_LOCKED_EMPLOYEE_PERMISSIONS);
  const defaults = {} as Record<EmployeeRole, RolePermissionDefault[]>;
  for (const role of EMPLOYEE_ROLES) {
    const granted = defaultPermissionsForRole(role);
    defaults[role] = EMPLOYEE_PERMISSIONS.map((permission) => ({
      permission,
      allowed: granted.has(permission),
      overridable: isOverridableEmployeePermission(permission),
      roleLocked: locked.has(permission),
    }));
  }
  return {
    roles: [...EMPLOYEE_ROLES],
    permissions: [...EMPLOYEE_PERMISSIONS],
    defaults,
  };
}
