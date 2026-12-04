/**
 * EMP.1b.2 — Employee login / session / logout (POS device-authorized).
 * Does not bind devices, issue licenses, or attach financial authorization.
 */

import type { FastifyInstance } from "fastify";

import {
  authorizeEmployeeSession,
} from "../lib/employees/employeeAuthMiddleware.js";
import { checkEmployeeDirectoryRateLimit } from "../lib/employees/employeeDirectoryRateLimit.js";
import { loginEmployeeWithPin } from "../lib/employees/employeeLogin.js";
import { listEmployeeDirectory } from "../lib/employees/employeeManagementService.js";
import {
  assertDeviceAlreadyAuthenticated,
  createEmployeeAuthMiddlewareDeps,
  createEmployeeLoginDeps,
  revokeEmployeeSession,
} from "../lib/employees/employeeSessionStore.js";
import { decodeEmployeeSessionToken } from "../lib/employees/employeeSessionToken.js";
import {
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";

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
  return copy;
}

export async function registerPosEmployeeRoutes(app: FastifyInstance) {
  const loginDeps = createEmployeeLoginDeps();
  const authDeps = createEmployeeAuthMiddlewareDeps(
    assertDeviceAlreadyAuthenticated,
  );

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
      },
      loginDeps,
    );

    if (!result.ok) {
      reply.code(result.statusCode);
      if (result.code === "RATE_LIMITED" && result.retryAfterMs) {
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
      role: result.role,
      permissions: result.permissions,
      deviceId: result.deviceId,
      // orgId omitted from unrestricted exposure — return only binding identity needed by POS
      orgBound: true,
    };
  });

  /**
   * EMP.1b.3 — Minimal login directory (device-authorized, no employee session).
   * Does not grant authentication or permissions.
   */
  app.get("/pos/employees/directory", async (request, reply) => {
    const q = request.query as DeviceAuthBody;
    const auth = await authenticatePosDevice({
      deviceId: q.deviceId,
      licenseKey: q.licenseKey,
    });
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
    const q = request.query as DeviceAuthBody;
    const auth = await authenticatePosDevice({
      deviceId: q.deviceId,
      licenseKey: q.licenseKey,
    });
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
    });
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const bearer = extractBearer(request.headers.authorization);
    const decoded = decodeEmployeeSessionToken(bearer);
    if (!decoded.ok) {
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

    return { ok: true, revoked };
  });
}
