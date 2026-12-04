/**
 * EMP.1b.1 — Merchant employee roles (organization-scoped).
 * Never conflate with Portal users or Caisty platform administrators.
 */

export const EMPLOYEE_ROLES = ["CASHIER", "MANAGER", "ADMIN"] as const;
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];

export function isEmployeeRole(value: unknown): value is EmployeeRole {
  return (
    typeof value === "string" &&
    (EMPLOYEE_ROLES as readonly string[]).includes(value)
  );
}

/**
 * Unknown / malformed roles fail closed — callers must not invent privileges.
 */
export function parseEmployeeRole(
  value: unknown,
): { ok: true; role: EmployeeRole } | { ok: false; reason: "unknown_role" } {
  if (!isEmployeeRole(value)) {
    return { ok: false, reason: "unknown_role" };
  }
  return { ok: true, role: value };
}

/** Merchant ADMIN ≠ platform / Super-Admin. */
export function employeeRoleGrantsPlatformAdmin(_role: EmployeeRole): false {
  return false;
}
