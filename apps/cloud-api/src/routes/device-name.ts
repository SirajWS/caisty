/**
 * EMP.DEVICE.2 — Rename a POS device (Cloud is authoritative for the name).
 *
 * - PUT /portal/devices/:deviceId/name — merchant owner only (EMP.OWNER.1).
 * - PUT /pos/device/name — the POS device itself (device + license key) with an
 *   employee session holding `cloud.manage` (employee ADMIN); own device only.
 *
 * Only the name changes; device id, station code, license, seats, assignments
 * and financial records are untouched. orgId always comes from authentication.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { renameOrgDevice, type DeviceRenameFailure } from "../lib/deviceRenameService.js";
import { authorizeEmployeeSession } from "../lib/employees/employeeAuthMiddleware.js";
import { requireMerchantOwner } from "../lib/employees/merchantOwnerAuth.js";
import {
  assertDeviceAlreadyAuthenticated,
  createEmployeeAuthMiddlewareDeps,
} from "../lib/employees/employeeSessionStore.js";
import { authenticatePosDevice, formatPosDeviceAuthFailure } from "../lib/posDeviceAuth.js";

type NameBody = { name?: unknown; orgId?: unknown };
type PosNameBody = NameBody & { deviceId?: string; licenseKey?: string };

function extractBearer(authorization: unknown): string | null {
  const header = String(authorization || "");
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
}

function clientOrgIdPresent(request: FastifyRequest): boolean {
  const body = request.body as Record<string, unknown> | undefined;
  const query = request.query as Record<string, unknown> | undefined;
  return Boolean(
    (body && typeof body === "object" && body.orgId != null) ||
      (query && typeof query === "object" && query.orgId != null),
  );
}

function failure(reply: FastifyReply, result: DeviceRenameFailure) {
  reply.code(result.statusCode);
  return {
    ok: false,
    code: result.code,
    message: result.message,
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

export async function registerDeviceNameRoutes(app: FastifyInstance) {
  const authDeps = createEmployeeAuthMiddlewareDeps(assertDeviceAlreadyAuthenticated);

  app.put<{ Params: { deviceId: string }; Body: NameBody }>(
    "/portal/devices/:deviceId/name",
    async (request, reply) => {
      if (clientOrgIdPresent(request)) {
        reply.code(403);
        return { ok: false, code: "forbidden_field", message: "orgId is not allowed." };
      }
      const owner = await requireMerchantOwner({ authorization: request.headers.authorization });
      if (!owner.ok) {
        reply.code(owner.statusCode);
        return { ok: false, code: owner.code, message: owner.message };
      }
      const result = await renameOrgDevice({
        actor: {
          actorType: "merchant_owner",
          orgId: owner.actor.orgId,
          customerId: owner.actor.customerId,
        },
        deviceId: request.params.deviceId,
        name: (request.body || {}).name,
      });
      if (!result.ok) return failure(reply, result);
      return result;
    },
  );

  app.put<{ Body: PosNameBody }>("/pos/device/name", async (request, reply) => {
    if (clientOrgIdPresent(request)) {
      reply.code(403);
      return { ok: false, code: "forbidden_field", message: "orgId is not allowed." };
    }
    const body = (request.body || {}) as PosNameBody;
    const auth = await authenticatePosDevice({
      deviceId: body.deviceId,
      licenseKey: body.licenseKey,
    });
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return formatPosDeviceAuthFailure(auth);
    }

    const session = await authorizeEmployeeSession(
      {
        bearerToken: extractBearer(request.headers.authorization),
        deviceOrgId: auth.context.orgId,
        deviceId: auth.context.deviceId,
        requestId: request.id, // AUDIT.LOGIN.1
        requiredPermission: "cloud.manage",
      },
      authDeps,
    );
    if (!session.ok) {
      reply.code(session.statusCode);
      return { ok: false, code: session.code, message: session.message };
    }

    const result = await renameOrgDevice({
      actor: {
        actorType: "employee_admin",
        orgId: auth.context.orgId,
        employeeId: session.context.employeeId,
        deviceId: auth.context.deviceId,
      },
      deviceId: auth.context.deviceId,
      name: body.name,
    });
    if (!result.ok) return failure(reply, result);
    return result;
  });
}
