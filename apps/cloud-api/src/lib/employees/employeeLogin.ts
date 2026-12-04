/**
 * EMP.1b.2/1b.3 — Employee login orchestration (device auth already established).
 * Never creates licenses/devices/seats. Generic auth failures reduce enumeration.
 *
 * EMP.1b.3: rate-limit hooks support persistent DB backing; session issuance
 * prefers atomic revoke+create for single-current-employee-per-device.
 */

import { verifyEmployeePin } from "./employeeCredentials.js";
import {
  checkEmployeeAuthRateLimit,
  clearEmployeeAuthFailures,
  recordEmployeeAuthFailure,
  type RateLimitDecision,
} from "./employeeAuthRateLimit.js";
import { validateEmployeePinInput } from "./employeePinPolicy.js";
import {
  defaultPermissionsForRole,
  resolveEmployeePermission,
  type EmployeePermission,
  type EmployeePermissionOverrideInput,
} from "./employeePermissions.js";
import { isEmployeeRole, type EmployeeRole } from "./employeeRoles.js";
import {
  newEmployeeSessionId,
  resolveEmployeeSessionTtlSeconds,
  signEmployeeSessionToken,
} from "./employeeSessionToken.js";
import { toPublicEmployee } from "./employeePublic.js";

export const EMPLOYEE_AUTH_GENERIC_FAILURE = {
  ok: false as const,
  code: "AUTH_FAILED" as const,
  message: "Employee authentication failed.",
  statusCode: 401 as const,
};

export type EmployeeLoginDeviceContext = {
  orgId: string;
  deviceId: string;
  licenseId: string;
};

export type EmployeeLoginEmployeeRow = {
  id: string;
  orgId: string;
  displayName: string;
  role: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  deactivatedAt: Date | null;
};

export type EmployeeLoginCredentialRow = {
  employeeId: string;
  orgId: string;
  pinHash: string | null;
  revokedAt: Date | null;
  rotatedAt: Date | null;
};

export type EmployeeLoginRateLimitHooks = {
  check: (input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
  }) => RateLimitDecision | Promise<RateLimitDecision>;
  recordFailure: (input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
  }) => RateLimitDecision | Promise<RateLimitDecision>;
  clearFailures: (input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
  }) => void | Promise<void>;
};

export type EmployeeLoginDeps = {
  findEmployeeById: (
    employeeId: string,
  ) => Promise<EmployeeLoginEmployeeRow | null>;
  findCredential: (
    employeeId: string,
  ) => Promise<EmployeeLoginCredentialRow | null>;
  listOverrides: (
    employeeId: string,
  ) => Promise<EmployeePermissionOverrideInput[]>;
  createSession: (input: {
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    tokenHash: string;
    issuedAt: Date;
    expiresAt: Date;
  }) => Promise<{ id: string }>;
  /** Optional: revoke other sessions on this device (employee switch). */
  revokeActiveSessionsOnDevice?: (input: {
    orgId: string;
    deviceId: string;
    reason: string;
  }) => Promise<void>;
  /**
   * Preferred EMP.1b.3 path: atomically revoke same-device sessions + insert.
   * When provided, revokeActiveSessionsOnDevice + createSession are skipped.
   */
  issueSessionAtomic?: (input: {
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    tokenHash: string;
    issuedAt: Date;
    expiresAt: Date;
    switchReason: string;
  }) => Promise<{ id: string }>;
  rateLimit?: EmployeeLoginRateLimitHooks;
  /**
   * EMP.DEVICE.1: the employee must hold an active assignment to this device.
   * Required — a missing hook denies login (no implicit device access).
   */
  isEmployeeAssignedToDevice?: (input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
  }) => Promise<boolean>;
};

export type EmployeeLoginSuccess = {
  ok: true;
  token: string;
  expiresAt: string;
  expiresInSeconds: number;
  sessionId: string;
  employee: NonNullable<ReturnType<typeof toPublicEmployee>>;
  role: EmployeeRole;
  permissions: EmployeePermission[];
  deviceId: string;
  orgId: string;
};

export type EmployeeLoginFailure =
  | typeof EMPLOYEE_AUTH_GENERIC_FAILURE
  | {
      ok: false;
      code: "RATE_LIMITED" | "INVALID_PIN_FORMAT";
      message: string;
      statusCode: 400 | 429;
      retryAfterMs?: number;
    };

const defaultRateLimit: EmployeeLoginRateLimitHooks = {
  check: checkEmployeeAuthRateLimit,
  recordFailure: recordEmployeeAuthFailure,
  clearFailures: clearEmployeeAuthFailures,
};

export async function loginEmployeeWithPin(
  input: {
    device: EmployeeLoginDeviceContext;
    employeeId: string;
    pin: unknown;
  },
  deps: EmployeeLoginDeps,
): Promise<EmployeeLoginSuccess | EmployeeLoginFailure> {
  const employeeId = String(input.employeeId || "").trim();
  if (!employeeId) {
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const pinCheck = validateEmployeePinInput(input.pin);
  if (!pinCheck.ok) {
    if (pinCheck.reason === "oversized" || pinCheck.reason === "non_numeric") {
      return {
        ok: false,
        code: "INVALID_PIN_FORMAT",
        message: "PIN format is invalid.",
        statusCode: 400,
      };
    }
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const rateLimit = deps.rateLimit ?? defaultRateLimit;
  const rate = await rateLimit.check({
    orgId: input.device.orgId,
    employeeId,
    deviceId: input.device.deviceId,
  });
  if (!rate.allowed) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: "Too many authentication attempts. Try again later.",
      statusCode: 429,
      retryAfterMs: rate.retryAfterMs,
    };
  }

  const employee = await deps.findEmployeeById(employeeId);
  if (
    !employee ||
    employee.orgId !== input.device.orgId ||
    String(employee.status).toLowerCase() !== "active" ||
    employee.deactivatedAt ||
    !isEmployeeRole(employee.role)
  ) {
    await rateLimit.recordFailure({
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
    });
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  // EMP.DEVICE.1: no assignment to this device → same generic failure
  // (checked before the PIN so unassigned devices cannot probe PINs).
  const assigned = deps.isEmployeeAssignedToDevice
    ? await deps.isEmployeeAssignedToDevice({
        orgId: input.device.orgId,
        employeeId,
        deviceId: input.device.deviceId,
      })
    : false;
  if (!assigned) {
    await rateLimit.recordFailure({
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
    });
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const credential = await deps.findCredential(employeeId);
  if (
    !credential ||
    credential.orgId !== input.device.orgId ||
    !credential.pinHash ||
    credential.revokedAt
  ) {
    await rateLimit.recordFailure({
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
    });
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const pinOk = await verifyEmployeePin(pinCheck.pin, credential.pinHash);
  if (!pinOk) {
    const after = await rateLimit.recordFailure({
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
    });
    if (!after.allowed) {
      return {
        ok: false,
        code: "RATE_LIMITED",
        message: "Too many authentication attempts. Try again later.",
        statusCode: 429,
        retryAfterMs: after.retryAfterMs,
      };
    }
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  await rateLimit.clearFailures({
    orgId: input.device.orgId,
    employeeId,
    deviceId: input.device.deviceId,
  });

  const sessionId = newEmployeeSessionId();
  const ttl = resolveEmployeeSessionTtlSeconds();
  const signed = signEmployeeSessionToken({
    sessionId,
    orgId: input.device.orgId,
    employeeId,
    deviceId: input.device.deviceId,
    ttlSeconds: ttl,
  });
  const issuedAt = new Date();

  let session: { id: string };
  if (deps.issueSessionAtomic) {
    session = await deps.issueSessionAtomic({
      id: sessionId,
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
      tokenHash: signed.tokenHash,
      issuedAt,
      expiresAt: signed.expiresAt,
      switchReason: "employee_switch",
    });
  } else {
    if (deps.revokeActiveSessionsOnDevice) {
      await deps.revokeActiveSessionsOnDevice({
        orgId: input.device.orgId,
        deviceId: input.device.deviceId,
        reason: "employee_switch",
      });
    }
    session = await deps.createSession({
      id: sessionId,
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
      tokenHash: signed.tokenHash,
      issuedAt,
      expiresAt: signed.expiresAt,
    });
  }
  if (session.id !== sessionId) {
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const overrides = await deps.listOverrides(employeeId);
  const permissions = [
    ...defaultPermissionsForRole(employee.role),
  ].filter((permission) => {
    const resolved = resolveEmployeePermission({
      orgId: input.device.orgId,
      employeeOrgId: employee.orgId,
      role: employee.role,
      status: employee.status,
      permission,
      overrides,
    });
    return resolved.allowed;
  }) as EmployeePermission[];

  for (const o of overrides) {
    if (o.effect !== "allow") continue;
    const resolved = resolveEmployeePermission({
      orgId: input.device.orgId,
      employeeOrgId: employee.orgId,
      role: employee.role,
      status: employee.status,
      permission: o.permission,
      overrides,
    });
    if (resolved.allowed && !permissions.includes(o.permission as EmployeePermission)) {
      if (resolved.reason === "allowed_override") {
        permissions.push(o.permission as EmployeePermission);
      }
    }
  }

  const publicEmployee = toPublicEmployee(employee);
  if (!publicEmployee) {
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  return {
    ok: true,
    token: signed.token,
    expiresAt: signed.expiresAt.toISOString(),
    expiresInSeconds: signed.expiresInSeconds,
    sessionId: session.id,
    employee: publicEmployee,
    role: employee.role,
    permissions,
    deviceId: input.device.deviceId,
    orgId: input.device.orgId,
  };
}
