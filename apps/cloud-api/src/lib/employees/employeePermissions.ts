/**
 * EMP.1b.1 — Centralized merchant employee permission registry and resolution.
 *
 * Default deny. Role defaults are deterministic. Overrides are explicit allow/deny.
 * Does not activate financial execution gates. Does not grant platform admin.
 */

import {
  employeeRoleGrantsPlatformAdmin,
  isEmployeeRole,
  type EmployeeRole,
} from "./employeeRoles.js";

export const EMPLOYEE_PERMISSIONS = [
  "sales.create",
  "receipts.read",
  "receipts.reprint",
  "reports.daily.read",
  "reports.organization.read",
  "orders.cancel_unpaid",
  "refunds.partial",
  "refunds.full",
  "products.manage",
  "inventory.manage",
  "shifts.manage",
  "employees.manage",
  "permissions.manage",
  "terminal.manage",
  "cloud.manage",
  "system.manage",
] as const;

export type EmployeePermission = (typeof EMPLOYEE_PERMISSIONS)[number];

export function isEmployeePermission(
  value: unknown,
): value is EmployeePermission {
  return (
    typeof value === "string" &&
    (EMPLOYEE_PERMISSIONS as readonly string[]).includes(value)
  );
}

/**
 * Permissions merchants may grant/deny via employee_permission_overrides.
 * Administrative / system capabilities stay role-locked (ADMIN defaults only).
 */
export const OVERRIDABLE_EMPLOYEE_PERMISSIONS = [
  "orders.cancel_unpaid",
  "refunds.partial",
  "refunds.full",
  "reports.daily.read",
  "receipts.reprint",
  "products.manage",
  "inventory.manage",
  "shifts.manage",
] as const satisfies readonly EmployeePermission[];

export type OverridableEmployeePermission =
  (typeof OVERRIDABLE_EMPLOYEE_PERMISSIONS)[number];

export function isOverridableEmployeePermission(
  value: unknown,
): value is OverridableEmployeePermission {
  return (
    typeof value === "string" &&
    (OVERRIDABLE_EMPLOYEE_PERMISSIONS as readonly string[]).includes(value)
  );
}

/** Role-locked: cannot be granted by override (must hold ADMIN role defaults). */
export const ROLE_LOCKED_EMPLOYEE_PERMISSIONS = [
  "employees.manage",
  "permissions.manage",
  "terminal.manage",
  "cloud.manage",
  "system.manage",
] as const satisfies readonly EmployeePermission[];

const CASHIER_DEFAULTS: ReadonlySet<EmployeePermission> = new Set([
  "sales.create",
  "receipts.read",
  "receipts.reprint",
  "reports.daily.read",
]);

const MANAGER_DEFAULTS: ReadonlySet<EmployeePermission> = new Set([
  "sales.create",
  "receipts.read",
  "receipts.reprint",
  "reports.daily.read",
  "reports.organization.read",
  "orders.cancel_unpaid",
  "refunds.partial",
  "refunds.full",
  "products.manage",
  "inventory.manage",
  "shifts.manage",
]);

const ADMIN_DEFAULTS: ReadonlySet<EmployeePermission> = new Set([
  ...MANAGER_DEFAULTS,
  "employees.manage",
  "permissions.manage",
  "terminal.manage",
  "cloud.manage",
  "system.manage",
]);

export function defaultPermissionsForRole(
  role: EmployeeRole,
): ReadonlySet<EmployeePermission> {
  switch (role) {
    case "CASHIER":
      return CASHIER_DEFAULTS;
    case "MANAGER":
      return MANAGER_DEFAULTS;
    case "ADMIN":
      return ADMIN_DEFAULTS;
    default: {
      const _exhaustive: never = role;
      void _exhaustive;
      return new Set();
    }
  }
}

export type EmployeePermissionEffect = "allow" | "deny";

export type EmployeePermissionOverrideInput = {
  permission: string;
  effect: EmployeePermissionEffect;
};

export type ResolveEmployeePermissionInput = {
  orgId: string;
  employeeOrgId: string;
  role: string;
  status: string;
  permission: string;
  overrides?: readonly EmployeePermissionOverrideInput[];
  /**
   * When mutating overrides for another employee, the acting employee's role.
   * Self-assignment of permissions.manage / employees.manage is rejected.
   */
  actor?: {
    employeeId: string;
    targetEmployeeId: string;
    role: string;
  };
};

export type ResolveEmployeePermissionResult = {
  allowed: boolean;
  reason:
    | "allowed_role_default"
    | "allowed_override"
    | "denied_inactive"
    | "denied_unknown_role"
    | "denied_unknown_permission"
    | "denied_cross_organization"
    | "denied_role_default"
    | "denied_override"
    | "denied_not_overridable"
    | "denied_privilege_escalation"
    | "denied_platform_admin_forbidden";
};

function normalizeStatus(status: string): string {
  return String(status || "")
    .trim()
    .toLowerCase();
}

/**
 * Pure permission resolution. Default deny. Deny overrides beat allows.
 * Cross-org always denied. Inactive always denied. Unknown permission denied.
 */
export function resolveEmployeePermission(
  input: ResolveEmployeePermissionInput,
): ResolveEmployeePermissionResult {
  const orgId = String(input.orgId || "").trim();
  const employeeOrgId = String(input.employeeOrgId || "").trim();
  if (!orgId || !employeeOrgId || orgId !== employeeOrgId) {
    return { allowed: false, reason: "denied_cross_organization" };
  }

  if (normalizeStatus(input.status) !== "active") {
    return { allowed: false, reason: "denied_inactive" };
  }

  if (!isEmployeeRole(input.role)) {
    return { allowed: false, reason: "denied_unknown_role" };
  }

  // Hard guarantee: merchant roles never imply platform admin.
  if (employeeRoleGrantsPlatformAdmin(input.role)) {
    return { allowed: false, reason: "denied_platform_admin_forbidden" };
  }

  if (!isEmployeePermission(input.permission)) {
    return { allowed: false, reason: "denied_unknown_permission" };
  }

  const permission = input.permission;
  const overrides = input.overrides || [];

  // Explicit deny wins (only for known, overridable permissions).
  const deny = overrides.find(
    (o) =>
      o.permission === permission &&
      o.effect === "deny" &&
      isOverridableEmployeePermission(permission),
  );
  if (deny) {
    return { allowed: false, reason: "denied_override" };
  }

  const allow = overrides.find(
    (o) => o.permission === permission && o.effect === "allow",
  );
  if (allow) {
    if (!isOverridableEmployeePermission(permission)) {
      return { allowed: false, reason: "denied_not_overridable" };
    }
    if (
      input.actor &&
      input.actor.employeeId === input.actor.targetEmployeeId &&
      (permission === "permissions.manage" ||
        permission === "employees.manage" ||
        ROLE_LOCKED_EMPLOYEE_PERMISSIONS.includes(
          permission as (typeof ROLE_LOCKED_EMPLOYEE_PERMISSIONS)[number],
        ))
    ) {
      return { allowed: false, reason: "denied_privilege_escalation" };
    }
    // Actor without ADMIN cannot grant role-locked permissions via override path.
    if (
      input.actor &&
      !isEmployeeRole(input.actor.role)
    ) {
      return { allowed: false, reason: "denied_unknown_role" };
    }
    if (
      input.actor &&
      isEmployeeRole(input.actor.role) &&
      input.actor.role !== "ADMIN" &&
      ROLE_LOCKED_EMPLOYEE_PERMISSIONS.includes(
        permission as (typeof ROLE_LOCKED_EMPLOYEE_PERMISSIONS)[number],
      )
    ) {
      return { allowed: false, reason: "denied_privilege_escalation" };
    }
    return { allowed: true, reason: "allowed_override" };
  }

  const defaults = defaultPermissionsForRole(input.role);
  if (defaults.has(permission)) {
    return { allowed: true, reason: "allowed_role_default" };
  }
  return { allowed: false, reason: "denied_role_default" };
}

/** Device auth / commercial license never imply employee permissions. */
export function deviceAuthImpliesEmployeePermission(): false {
  return false;
}

export function licenseImpliesEmployeePermission(): false {
  return false;
}
