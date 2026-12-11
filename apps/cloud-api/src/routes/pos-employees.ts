/**
 * EMP.1b.2 — Employee login / session / logout (POS device-authorized).
 * Does not bind devices, issue licenses, or attach financial authorization.
 */

import type { FastifyInstance } from "fastify";

import {
  authorizeEmployeeSession,
} from "../lib/employees/employeeAuthMiddleware.js";
import { checkEmployeeDirectoryRateLimit } from "../lib/employees/employeeDirectoryRateLimit.js";
import {
  loginEmployeeWithPin,
  type EmployeeLoginDeps,
  type EmployeeLoginFailure,
  type EmployeeLoginSuccess,
} from "../lib/employees/employeeLogin.js";
import {
  loginAuthEventToInput,
  recordEmployeeAuthEvent,
  sessionDedupeKey,
} from "../lib/employees/employeeAuthEvents.js";
import { listEmployeeDirectory } from "../lib/employees/employeeManagementService.js";
import {
  assertDeviceAlreadyAuthenticated,
  createEmployeeAuthMiddlewareDeps,
  createEmployeeLoginDeps,
  revokeEmployeeSession,
} from "../lib/employees/employeeSessionStore.js";
import { authenticatePosDeviceRequest } from "../lib/posDeviceCredentials.js";
import { decodeEmployeeSessionToken } from "../lib/employees/employeeSessionToken.js";
import {
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";
import { sessionNameProofFor } from "../lib/employees/employeeSessionNameProof.js";

type DeviceAuthBody = {
  deviceId?: string;
  licenseKey?: string;
};

type LoginBody = DeviceAuthBody & {
  employeeId?: string;
  pin?: string;
};

function extractBearer(authorization: unknown): string | null {
  const header = String(authorization || "");
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
}

function redactAuthBody(body: Record<string, unknown>) {
  const copy = { ...body };
  if ("pin" in copy) copy.pin = "[redacted]";
  if ("licenseKey" in copy) copy.licenseKey = "[redacted]";
  return copy;
}

type Reply = { code: (statusCode: number) => unknown; header: (name: string, value: string) => unknown };

function sendLoginResult(reply: Reply, result: EmployeeLoginSuccess | EmployeeLoginFailure) {
  if (!result.ok) {
    reply.code(result.statusCode);
    if (result.code === "RATE_LIMITED" && "retryAfterMs" in result && result.retryAfterMs) {
      reply.header("Retry-After", String(Math.ceil(result.retryAfterMs / 1000)));
    }
    return {
      ok: false,
      code: result.code,
      message: result.message,
    };
  }
  return {
    ok: true,
    token: result.token,
    expiresAt: result.expiresAt,
    expiresInSeconds: result.expiresInSeconds,
    sessionId: result.sessionId,
    employee: result.employee,
    // EMP.SALES.1 — Cloud vouches for the session's display name (not a credential).
    nameProof: sessionNameProofFor({
      sessionId: result.sessionId,
      employeeId: result.employee.id,
      displayName: result.employee.displayName,
    }),
    role: result.role,
    permissions: result.permissions,
    deviceId: result.deviceId,
    // orgId omitted from unrestricted exposure — return only binding identity needed by POS
    orgBound: true,
  };
}

export async function registerPosEmployeeRoutes(app: FastifyInstance) {
  const loginDeps = createEmployeeLoginDeps();
  const authDeps = createEmployeeAuthMiddlewareDeps(
    assertDeviceAlreadyAuthenticated,
  );
  // AUDIT.LOGIN.1 — per-request audit hook (server request id for correlation).
  const auditedLoginDeps = (
    requestId: string,
    extraMetadata?: Record<string, unknown>,
  ): EmployeeLoginDeps => ({
    ...loginDeps,
    onAuthEvent: async (event) => {
      const input = loginAuthEventToInput(event, requestId);
      if (event.kind === "success" && extraMetadata) {
        input.metadata = { ...input.metadata, ...extraMetadata };
      }
      await recordEmployeeAuthEvent(input);
    },
  });

  app.post<{ Body: LoginBody }>("/pos/employees/login", async (request, reply) => {
    const body = (request.body || {}) as LoginBody;
    // Never log PIN — redact if request logging includes body.
    request.log.info(
      { body: redactAuthBody(body as Record<string, unknown>) },
      "POST /pos/employees/login",
    );

    const auth = await authenticatePosDevice({
      deviceId: body.deviceId,
      licenseKey: body.licenseKey,
      allowExpired: true,
    });
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const result = await loginEmployeeWithPin(
      {
        device: {
          orgId: auth.context.orgId,
          deviceId: auth.context.deviceId,
          licenseId: auth.context.licenseId,
        },
        employeeId: String(body.employeeId || ""),
        pin: body.pin,
        mode: "login",
      },
      auditedLoginDeps(request.id),
    );

    return sendLoginResult(reply, result);
  });

  /**
   * AUDIT.LOGIN.1 — unlock the optional POS inactivity lock.
   * The caller must present its current, still valid session for this device;
   * the employee comes from that verified session (never from the body), so an
   * unlock cannot be claimed by a client flag and cannot revive an expired or
   * revoked session. The PIN is verified exactly like a login (same throttling);
   * success issues a new session and revokes the locked one (reason "unlock").
   */
  app.post<{ Body: DeviceAuthBody & { pin?: string } }>("/pos/employees/unlock", async (request, reply) => {
    const body = (request.body || {}) as DeviceAuthBody & { pin?: string };
    request.log.info(
      { body: redactAuthBody(body as Record<string, unknown>) },
      "POST /pos/employees/unlock",
    );

    const auth = await authenticatePosDevice({
      deviceId: body.deviceId,
      licenseKey: body.licenseKey,
      allowExpired: true,
    });
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const sessionAuth = await authorizeEmployeeSession(
      {
        bearerToken: extractBearer(request.headers.authorization),
        deviceOrgId: auth.context.orgId,
        deviceId: auth.context.deviceId,
        requestId: request.id,
      },
      authDeps,
    );
    if (!sessionAuth.ok) {
      reply.code(sessionAuth.statusCode);
      return {
        ok: false,
        code: sessionAuth.code,
        message: sessionAuth.message,
      };
    }

    const result = await loginEmployeeWithPin(
      {
        device: {
          orgId: auth.context.orgId,
          deviceId: auth.context.deviceId,
          licenseId: auth.context.licenseId,
        },
        employeeId: sessionAuth.context.employeeId,
        pin: body.pin,
        mode: "unlock",
      },
      auditedLoginDeps(request.id, { replacedSessionId: sessionAuth.context.sessionId }),
    );

    return sendLoginResult(reply, result);
  });

  /**
   * EMP.1b.3 — Minimal login directory (device-authorized, no employee session).
   * Does not grant authentication or permissions.
   */
  app.get("/pos/employees/directory", async (request, reply) => {
    // OPS.LOG.1: headers first; legacy query credentials still accepted.
    const auth = await authenticatePosDeviceRequest(request, true);
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const rate = checkEmployeeDirectoryRateLimit({
      orgId: auth.context.orgId,
      deviceId: auth.context.deviceId,
    });
    if (!rate.allowed) {
      reply.code(429);
      reply.header("Retry-After", String(Math.ceil(rate.retryAfterMs / 1000)));
      return {
        ok: false,
        code: "RATE_LIMITED",
        message: "Too many directory requests. Try again later.",
      };
    }

    // EMP.DEVICE.1: org and device come from device auth, never the query.
    const directory = await listEmployeeDirectory({
      orgId: auth.context.orgId,
      deviceId: auth.context.deviceId,
    });
    return {
      ok: true,
      employees: directory.employees,
      deviceId: auth.context.deviceId,
    };
  });

  app.get("/pos/employees/session", async (request, reply) => {
    // OPS.LOG.1: headers first; legacy query credentials still accepted.
    const auth = await authenticatePosDeviceRequest(request, true);
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const bearer = extractBearer(request.headers.authorization);
    const sessionAuth = await authorizeEmployeeSession(
      {
        bearerToken: bearer,
        deviceOrgId: auth.context.orgId,
        deviceId: auth.context.deviceId,
        requestId: request.id,
      },
      authDeps,
    );
    if (!sessionAuth.ok) {
      reply.code(sessionAuth.statusCode);
      return {
        ok: false,
        code: sessionAuth.code,
        message: sessionAuth.message,
      };
    }

    return {
      ok: true,
      sessionId: sessionAuth.context.sessionId,
      employeeId: sessionAuth.context.employeeId,
      displayName: sessionAuth.context.displayName,
      // EMP.SALES.1 — refreshed with the current name on every confirmation.
      nameProof: sessionNameProofFor({
        sessionId: sessionAuth.context.sessionId,
        employeeId: sessionAuth.context.employeeId,
        displayName: sessionAuth.context.displayName,
      }),
      role: sessionAuth.context.role,
      permissions: sessionAuth.context.permissions,
      deviceId: sessionAuth.context.deviceId,
      expiresAt: sessionAuth.context.expiresAt,
    };
  });

  app.post<{ Body: DeviceAuthBody }>("/pos/employees/logout", async (request, reply) => {
    const body = (request.body || {}) as DeviceAuthBody;
    const auth = await authenticatePosDevice({
      deviceId: body.deviceId,
      licenseKey: body.licenseKey,
      allowExpired: true,
    });
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const bearer = extractBearer(request.headers.authorization);
    const decoded = decodeEmployeeSessionToken(bearer);
    if (!decoded.ok) {
      // AUDIT.LOGIN.1 — an expired session presented at logout is audited once.
      if (decoded.code === "TOKEN_EXPIRED" && bearer && authDeps.onExpiredToken) {
        try {
          await authDeps.onExpiredToken({
            token: bearer,
            deviceOrgId: auth.context.orgId,
            deviceId: auth.context.deviceId,
            requestId: request.id,
          });
        } catch {
          // Auditing never changes the logout outcome.
        }
      }
      reply.code(401);
      return {
        ok: false,
        code: decoded.code,
        message: decoded.message,
      };
    }

    // Validate session belongs to this device before revoke.
    const sessionAuth = await authorizeEmployeeSession(
      {
        bearerToken: bearer,
        deviceOrgId: auth.context.orgId,
        deviceId: auth.context.deviceId,
        requestId: request.id,
      },
      authDeps,
    );
    if (!sessionAuth.ok) {
      // Already invalid — treat logout as idempotent success for expired/revoked.
      if (
        sessionAuth.code.startsWith("SESSION_") ||
        sessionAuth.code === "TOKEN_EXPIRED"
      ) {
        return { ok: true, revoked: false };
      }
      reply.code(sessionAuth.statusCode);
      return {
        ok: false,
        code: sessionAuth.code,
        message: sessionAuth.message,
      };
    }

    const revoked = await revokeEmployeeSession({
      sessionId: sessionAuth.context.sessionId,
      orgId: auth.context.orgId,
      deviceId: auth.context.deviceId,
      reason: "logout",
    });

    // AUDIT.LOGIN.1 — only a logout that actually ended the session is recorded.
    if (revoked) {
      await recordEmployeeAuthEvent({
        orgId: auth.context.orgId,
        eventType: "LOGOUT",
        employeeId: sessionAuth.context.employeeId,
        deviceId: auth.context.deviceId,
        sessionId: sessionAuth.context.sessionId,
        reasonCode: "logout",
        revocationReason: "logout",
        requestId: request.id,
        dedupeKey: sessionDedupeKey("LOGOUT", sessionAuth.context.sessionId),
      });
    }

    return { ok: true, revoked };
  });
}
