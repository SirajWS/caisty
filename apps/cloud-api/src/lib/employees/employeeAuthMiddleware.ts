/**
 * EMP.1b.2 — Reusable employee session authorization helper.
 * Not attached to financial execution routes in this package.
 */

import {
  EMPLOYEE_PERMISSIONS,
  resolveEmployeePermission,
  type EmployeePermission,
  type EmployeePermissionOverrideInput,
} from "./employeePermissions.js";
import { isEmployeeRole, type EmployeeRole } from "./employeeRoles.js";
import { validateEmployeeSessionState } from "./employeeSessionPolicy.js";
import {
  decodeEmployeeSessionToken,
  hashEmployeeSessionBearer,
} from "./employeeSessionToken.js";
import { toPublicEmployee } from "./employeePublic.js";

export type EmployeeAuthContext = {
  sessionId: string;
  orgId: string;
  employeeId: string;
  deviceId: string;
  role: EmployeeRole;
  displayName: string;
  permissions: EmployeePermission[];
  expiresAt: string;
};

export type EmployeeAuthMiddlewareDeps = {
  findSessionById: (sessionId: string) => Promise<{
    id: string;
    orgId: string;
    employeeId: string;
    deviceId: string;
    issuedAt: Date;
    expiresAt: Date;
    revokedAt: Date | null;
    revocationReason?: string | null;
    tokenHash: string;
  } | null>;
  /**
   * AUDIT.LOGIN.1 — called once per rejected request for a revoked or expired
   * session whose token signature and stored hash were verified. The
   * implementation records at most one event per session. Errors are ignored.
   */
  onSessionRejected?: (event: {
    kind: "revoked" | "expired";
    session: {
      id: string;
      orgId: string;
      employeeId: string;
      deviceId: string;
      revocationReason?: string | null;
    };
    requestId?: string | null;
  }) => void | Promise<void>;
  /**
   * AUDIT.LOGIN.1 — an expired JWT carries no verified session id; the
   * implementation re-verifies the signature (ignoring expiry) and the stored
   * token hash before reporting it through onSessionRejected.
   */
  onExpiredToken?: (event: {
    token: string;
    deviceOrgId: string;
    deviceId: string;
    requestId?: string | null;
  }) => void | Promise<void>;
  findEmployeeById: (employeeId: string) => Promise<{
    id: string;
    orgId: string;
    displayName: string;
    role: string;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    deactivatedAt: Date | null;
  } | null>;
  findCredential: (employeeId: string) => Promise<{
    employeeId: string;
    orgId: string;
    pinHash: string | null;
    revokedAt: Date | null;
    rotatedAt: Date | null;
  } | null>;
  listOverrides: (
    employeeId: string,
  ) => Promise<EmployeePermissionOverrideInput[]>;
  assertDeviceStillAuthorized: (input: {
    orgId: string;
    deviceId: string;
  }) => Promise<{ ok: true } | { ok: false; statusCode: number; message: string }>;
  /**
   * EMP.DEVICE.1: session is valid only while the employee is still assigned
   * to the session's device. Missing hook → denied (fail closed).
   */
  isEmployeeAssignedToDevice?: (input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
  }) => Promise<boolean>;
};

export type EmployeeAuthFailure = {
  ok: false;
  statusCode: 401 | 403;
  code: string;
  message: string;
};

function listEffectivePermissions(
  orgId: string,
  employeeOrgId: string,
  role: EmployeeRole,
  status: string,
  overrides: EmployeePermissionOverrideInput[],
): EmployeePermission[] {
  const out: EmployeePermission[] = [];
  for (const permission of EMPLOYEE_PERMISSIONS) {
    const r = resolveEmployeePermission({
      orgId,
      employeeOrgId,
      role,
      status,
      permission,
      overrides,
    });
    if (r.allowed) out.push(permission);
  }
  return out;
}

export async function authorizeEmployeeSession(
  input: {
    bearerToken: unknown;
    deviceOrgId: string;
    deviceId: string;
    requiredPermission?: EmployeePermission;
    /** AUDIT.LOGIN.1 — server request id for audit correlation. */
    requestId?: string | null;
  },
  deps: EmployeeAuthMiddlewareDeps,
): Promise<{ ok: true; context: EmployeeAuthContext } | EmployeeAuthFailure> {
  const decoded = decodeEmployeeSessionToken(input.bearerToken);
  if (!decoded.ok) {
    if (decoded.code === "TOKEN_EXPIRED" && deps.onExpiredToken && typeof input.bearerToken === "string") {
      try {
        await deps.onExpiredToken({
          token: input.bearerToken,
          deviceOrgId: input.deviceOrgId,
          deviceId: input.deviceId,
          requestId: input.requestId ?? null,
        });
      } catch {
        // Auditing never changes the authorization outcome.
      }
    }
    return {
      ok: false,
      statusCode: 401,
      code: decoded.code,
      message: decoded.message,
    };
  }

  if (
    decoded.payload.orgId !== input.deviceOrgId ||
    decoded.payload.deviceId !== input.deviceId
  ) {
    return {
      ok: false,
      statusCode: 403,
      code: "SESSION_DEVICE_MISMATCH",
      message: "Employee session is not valid for this device.",
    };
  }

  const session = await deps.findSessionById(decoded.payload.sid);
  if (!session) {
    return {
      ok: false,
      statusCode: 401,
      code: "SESSION_UNKNOWN",
      message: "Employee session is invalid.",
    };
  }

  const tokenHash = hashEmployeeSessionBearer(decoded.token);
  const employee = await deps.findEmployeeById(session.employeeId);
  if (!employee) {
    return {
      ok: false,
      statusCode: 401,
      code: "EMPLOYEE_UNKNOWN",
      message: "Employee session is invalid.",
    };
  }

  const credential = await deps.findCredential(employee.id);
  const state = validateEmployeeSessionState({
    session,
    employee,
    credential,
    expectedOrgId: input.deviceOrgId,
    expectedDeviceId: input.deviceId,
    tokenHash,
  });
  if (!state.ok) {
    if ((state.reason === "revoked" || state.reason === "expired") && deps.onSessionRejected) {
      try {
        await deps.onSessionRejected({
          kind: state.reason,
          session,
          requestId: input.requestId ?? null,
        });
      } catch {
        // Auditing never changes the authorization outcome.
      }
    }
    return {
      ok: false,
      statusCode: 401,
      code: `SESSION_${state.reason.toUpperCase()}`,
      message: "Employee session is not active.",
    };
  }

  if (
    decoded.payload.employeeId !== session.employeeId ||
    decoded.payload.orgId !== session.orgId ||
    decoded.payload.deviceId !== session.deviceId
  ) {
    return {
      ok: false,
      statusCode: 401,
      code: "SESSION_CLAIM_MISMATCH",
      message: "Employee session is invalid.",
    };
  }

  const assigned = deps.isEmployeeAssignedToDevice
    ? await deps.isEmployeeAssignedToDevice({
        orgId: session.orgId,
        employeeId: session.employeeId,
        deviceId: session.deviceId,
      })
    : false;
  if (!assigned) {
    return {
      ok: false,
      statusCode: 401,
      code: "SESSION_ASSIGNMENT_REVOKED",
      message: "Employee is no longer assigned to this device.",
    };
  }

  const deviceOk = await deps.assertDeviceStillAuthorized({
    orgId: input.deviceOrgId,
    deviceId: input.deviceId,
  });
  if (!deviceOk.ok) {
    return {
      ok: false,
      statusCode: deviceOk.statusCode === 403 ? 403 : 401,
      code: "DEVICE_UNAUTHORIZED",
      message: deviceOk.message,
    };
  }

  if (!isEmployeeRole(employee.role)) {
    return {
      ok: false,
      statusCode: 403,
      code: "ROLE_INVALID",
      message: "Employee role is invalid.",
    };
  }

  const overrides = await deps.listOverrides(employee.id);
  const permissions = listEffectivePermissions(
    input.deviceOrgId,
    employee.orgId,
    employee.role,
    employee.status,
    overrides,
  );

  if (input.requiredPermission) {
    const allowed = resolveEmployeePermission({
      orgId: input.deviceOrgId,
      employeeOrgId: employee.orgId,
      role: employee.role,
      status: employee.status,
      permission: input.requiredPermission,
      overrides,
    });
    if (!allowed.allowed) {
      return {
        ok: false,
        statusCode: 403,
        code: "PERMISSION_DENIED",
        message: "Permission denied.",
      };
    }
  }

  const pub = toPublicEmployee(employee);
  if (!pub) {
    return {
      ok: false,
      statusCode: 401,
      code: "EMPLOYEE_INVALID",
      message: "Employee session is invalid.",
    };
  }

  return {
    ok: true,
    context: {
      sessionId: session.id,
      orgId: session.orgId,
      employeeId: employee.id,
      deviceId: session.deviceId,
      role: employee.role,
      displayName: pub.displayName,
      permissions,
      expiresAt: session.expiresAt.toISOString(),
    },
  };
}
