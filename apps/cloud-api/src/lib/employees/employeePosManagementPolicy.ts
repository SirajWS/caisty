/**
 * EMP.1f — what an employee ADMIN may do from the POS (Users & Permissions).
 *
 * The POS reuses the Cloud employee management service with an
 * `employee_admin` actor. On top of the service's own owner-only rules
 * (create / assign / reactivate ADMIN, reset an ADMIN PIN, device assignment),
 * the POS path:
 * - never changes employee ADMIN accounts (managed in the Business Portal);
 * - never lets the acting employee change their own account or permissions;
 * - only creates or assigns CASHIER and MANAGER roles.
 * Pure function: unit-testable, no database access.
 */

import { isEmployeeRole, type EmployeeRole } from "./employeeRoles.js";

export type PosEmployeeManagementOperation =
  | "update"
  | "deactivate"
  | "reactivate"
  | "reset_pin"
  | "permissions";

export const POS_MANAGEABLE_ROLES: readonly EmployeeRole[] = ["CASHIER", "MANAGER"];

export type PosEmployeeManagementDecision =
  | { allowed: true }
  | { allowed: false; statusCode: 403; code: string; message: string };

const deny = (code: string, message: string): PosEmployeeManagementDecision => ({
  allowed: false,
  statusCode: 403,
  code,
  message,
});

/** Role requested on create or update (undefined = unchanged). */
export function evaluatePosRequestedRole(role: unknown): PosEmployeeManagementDecision {
  if (role === undefined) return { allowed: true };
  if (isEmployeeRole(role) && !POS_MANAGEABLE_ROLES.includes(role)) {
    return deny(
      "ADMIN_OWNER_ONLY",
      "Employee ADMIN accounts are managed by the merchant owner in the Business Portal.",
    );
  }
  return { allowed: true };
}

export function evaluatePosEmployeeManagement(input: {
  actorEmployeeId: string;
  target: { id: string; role: string };
  operation: PosEmployeeManagementOperation;
  requestedRole?: unknown;
}): PosEmployeeManagementDecision {
  if (input.target.id === input.actorEmployeeId) {
    return deny(
      "SELF_MANAGEMENT_FORBIDDEN",
      "Employees cannot change their own account or permissions here.",
    );
  }
  if (input.target.role === "ADMIN") {
    return deny(
      "ADMIN_OWNER_ONLY",
      "Employee ADMIN accounts are managed by the merchant owner in the Business Portal.",
    );
  }
  if (input.operation === "update") return evaluatePosRequestedRole(input.requestedRole);
  return { allowed: true };
}
