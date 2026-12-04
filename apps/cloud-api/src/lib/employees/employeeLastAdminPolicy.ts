/**
 * EMP.1b.3 — Last-admin / recovery policy.
 *
 * Recovery path: verified Portal merchant-owner (customers.orgId) can always
 * bootstrap or restore an employee ADMIN. Employee ADMIN is operational only.
 *
 * - Merchant-owner may deactivate/demote the last employee ADMIN.
 * - Employee-admin actors may NOT deactivate or demote the last active ADMIN.
 * - Reactivation never restores prior sessions.
 */

export type LastAdminDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: "LAST_ADMIN_PROTECTED";
      message: string;
    };

export function evaluateLastAdminProtection(input: {
  actorType: "merchant_owner" | "employee_admin";
  activeAdminCountBefore: number;
  targetIsActiveAdmin: boolean;
  operation: "deactivate" | "demote_from_admin";
}): LastAdminDecision {
  if (input.actorType === "merchant_owner") {
    return { allowed: true };
  }
  if (
    input.targetIsActiveAdmin &&
    input.activeAdminCountBefore <= 1 &&
    (input.operation === "deactivate" || input.operation === "demote_from_admin")
  ) {
    return {
      allowed: false,
      code: "LAST_ADMIN_PROTECTED",
      message:
        "Cannot remove the last active merchant employee ADMIN. Use the Business Portal merchant-owner account to recover.",
    };
  }
  return { allowed: true };
}

export const LAST_ADMIN_RECOVERY_POLICY = {
  durableRecoveryActor: "portal_merchant_owner",
  employeeAdminIsDurableRecovery: false,
  merchantOwnerMayRemoveLastEmployeeAdmin: true,
  employeeAdminMayRemoveLastEmployeeAdmin: false,
  reactivationRestoresSessions: false,
} as const;
