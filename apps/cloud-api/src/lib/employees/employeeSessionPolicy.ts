/**
 * EMP.1b.2 — Pure session lifecycle policy (unit-testable without DB).
 */

export type SessionRowLike = {
  id: string;
  orgId: string;
  employeeId: string;
  deviceId: string;
  issuedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  tokenHash: string;
};

export type EmployeeRowLike = {
  id: string;
  orgId: string;
  status: string;
  role: string;
  deactivatedAt?: Date | null;
};

export type CredentialRowLike = {
  employeeId: string;
  orgId: string;
  pinHash: string | null;
  revokedAt: Date | null;
  rotatedAt: Date | null;
};

export type ValidateSessionInput = {
  session: SessionRowLike;
  employee: EmployeeRowLike;
  credential?: CredentialRowLike | null;
  expectedOrgId: string;
  expectedDeviceId: string;
  tokenHash: string;
  now?: Date;
};

export type ValidateSessionResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "revoked"
        | "expired"
        | "org_mismatch"
        | "device_mismatch"
        | "employee_inactive"
        | "employee_mismatch"
        | "token_mismatch"
        | "credential_revoked"
        | "credential_rotated";
    };

export function validateEmployeeSessionState(
  input: ValidateSessionInput,
): ValidateSessionResult {
  const now = input.now ?? new Date();
  if (input.session.tokenHash !== input.tokenHash) {
    return { ok: false, reason: "token_mismatch" };
  }
  if (input.session.orgId !== input.expectedOrgId) {
    return { ok: false, reason: "org_mismatch" };
  }
  if (input.session.deviceId !== input.expectedDeviceId) {
    return { ok: false, reason: "device_mismatch" };
  }
  if (input.session.employeeId !== input.employee.id) {
    return { ok: false, reason: "employee_mismatch" };
  }
  if (input.employee.orgId !== input.expectedOrgId) {
    return { ok: false, reason: "org_mismatch" };
  }
  if (
    String(input.employee.status).toLowerCase() !== "active" ||
    input.employee.deactivatedAt
  ) {
    return { ok: false, reason: "employee_inactive" };
  }
  if (input.session.revokedAt) {
    return { ok: false, reason: "revoked" };
  }
  if (input.session.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: "expired" };
  }
  if (input.credential?.revokedAt) {
    return { ok: false, reason: "credential_revoked" };
  }
  if (
    input.credential?.rotatedAt &&
    input.credential.rotatedAt.getTime() > input.session.issuedAt.getTime()
  ) {
    return { ok: false, reason: "credential_rotated" };
  }
  return { ok: true };
}

/** Replay on another device must fail even if JWT still verifies. */
export function sessionBoundToDevice(
  sessionDeviceId: string,
  requestDeviceId: string,
): boolean {
  return (
    String(sessionDeviceId).trim() === String(requestDeviceId).trim() &&
    Boolean(String(sessionDeviceId).trim())
  );
}
