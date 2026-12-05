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

/**
 * AUDIT.LOGIN.1 — server-side authentication outcome for the audit trail.
 * `employeeId` is set only once the employee is verified to belong to the
 * device's organization; unknown or foreign IDs are never passed on.
 * Never carries the PIN, its hash or the issued token.
 */
export type EmployeeLoginAuthEvent = {
  /** "session_revoked": a session on this device replaced by this sign-in. */
  kind: "success" | "failed" | "throttled" | "session_revoked";
  mode: "login" | "unlock";
  orgId: string;
  deviceId: string;
  employeeId: string | null;
  sessionId?: string | null;
  reason: string;
  scope?: string | null;
  /** Requests that do not count toward throttling are collapsed per window. */
  collapse?: boolean;
  /** For "session_revoked": the reason stored on the replaced session. */
  revocationReason?: string | null;
};

/** AUDIT.LOGIN.1 — a session revoked because this sign-in replaced it. */
export type ReplacedEmployeeSession = { id: string; employeeId: string };

export type EmployeeLoginDeps = {
  /** AUDIT.LOGIN.1 — best-effort audit hook; errors are ignored. */
  onAuthEvent?: (event: EmployeeLoginAuthEvent) => void | Promise<void>;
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
  }) => Promise<void | ReplacedEmployeeSession[]>;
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
  }) => Promise<{ id: string; revoked?: ReplacedEmployeeSession[] }>;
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
    /**
     * AUDIT.LOGIN.1 — set to "unlock" only by the unlock route after it has
     * verified the caller's current session for this employee and device.
     */
    mode?: "login" | "unlock";
  },
  deps: EmployeeLoginDeps,
): Promise<EmployeeLoginSuccess | EmployeeLoginFailure> {
  const employeeId = String(input.employeeId || "").trim();
  const mode = input.mode === "unlock" ? "unlock" : "login";
  const emit = async (
    event: Omit<EmployeeLoginAuthEvent, "mode" | "orgId" | "deviceId">,
  ) => {
    if (!deps.onAuthEvent) return;
    try {
      await deps.onAuthEvent({
        ...event,
        mode,
        orgId: input.device.orgId,
        deviceId: input.device.deviceId,
      });
    } catch {
      // Auditing never changes the authentication outcome.
    }
  };
  /** Attribute an event only to an employee verified to be in this org. */
  const verifiedEmployeeId = async (): Promise<string | null> => {
    try {
      const row = await deps.findEmployeeById(employeeId);
      return row && row.orgId === input.device.orgId ? row.id : null;
    } catch {
      return null;
    }
  };

  if (!employeeId) {
    await emit({ kind: "failed", reason: "employee_missing", employeeId: null, collapse: true });
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const pinCheck = validateEmployeePinInput(input.pin);
  if (!pinCheck.ok) {
    await emit({
      kind: "failed",
      reason: "invalid_pin_format",
      employeeId: null,
      collapse: true,
    });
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
    await emit({
      kind: "throttled",
      reason: "locked_out",
      scope: rate.scope ?? null,
      employeeId: await verifiedEmployeeId(),
    });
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
    const known = Boolean(employee && employee.orgId === input.device.orgId);
    await emit({
      kind: "failed",
      reason: known ? "employee_inactive" : "unknown_employee",
      employeeId: known ? employee!.id : null,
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
    await emit({ kind: "failed", reason: "device_not_assigned", employeeId: employee.id });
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
    await emit({ kind: "failed", reason: "credential_unavailable", employeeId: employee.id });
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  const pinOk = await verifyEmployeePin(pinCheck.pin, credential.pinHash);
  if (!pinOk) {
    const after = await rateLimit.recordFailure({
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
    });
    await emit({ kind: "failed", reason: "wrong_pin", employeeId: employee.id });
    if (!after.allowed) {
      await emit({
        kind: "throttled",
        reason: "lockout_started",
        scope: after.scope ?? null,
        employeeId: employee.id,
      });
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

  const switchReason = mode === "unlock" ? "unlock" : "employee_switch";
  let session: { id: string };
  let replaced: ReplacedEmployeeSession[] = [];
  if (deps.issueSessionAtomic) {
    const issued = await deps.issueSessionAtomic({
      id: sessionId,
      orgId: input.device.orgId,
      employeeId,
      deviceId: input.device.deviceId,
      tokenHash: signed.tokenHash,
      issuedAt,
      expiresAt: signed.expiresAt,
      // AUDIT.LOGIN.1 — the replaced session records why it ended.
      switchReason,
    });
    replaced = Array.isArray(issued.revoked) ? issued.revoked : [];
    session = { id: issued.id };
  } else {
    if (deps.revokeActiveSessionsOnDevice) {
      const revoked = await deps.revokeActiveSessionsOnDevice({
        orgId: input.device.orgId,
        deviceId: input.device.deviceId,
        reason: switchReason,
      });
      replaced = Array.isArray(revoked) ? revoked : [];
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
  // AUDIT.LOGIN.1 — record replaced sessions when they are revoked (not only
  // when their old token is presented again; the same dedupe key prevents a
  // second event then).
  for (const old of replaced) {
    if (!old?.id || old.id === sessionId) continue;
    await emit({
      kind: "session_revoked",
      reason: "session_replaced",
      revocationReason: switchReason,
      employeeId: old.employeeId || null,
      sessionId: old.id,
    });
  }

  if (session.id !== sessionId) {
    await emit({ kind: "failed", reason: "session_issue_failed", employeeId: employee.id });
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
    await emit({ kind: "failed", reason: "session_issue_failed", employeeId: employee.id });
    return EMPLOYEE_AUTH_GENERIC_FAILURE;
  }

  await emit({
    kind: "success",
    reason: mode === "unlock" ? "pin_verified_unlock" : "pin_verified",
    employeeId: employee.id,
    sessionId: session.id,
  });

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
