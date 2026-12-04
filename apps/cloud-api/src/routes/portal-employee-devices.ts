/**
 * EMP.DEVICE.1 — Portal owner API for employee ↔ POS device assignments.
 *
 * Owner-only (EMP.OWNER.1 requireMerchantOwner). The organization comes from
 * the verified owner, never from the request; client-supplied orgId is refused.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  assignEmployeeToDevice,
  listDeviceEmployeeAssignments,
  listEmployeeDeviceAssignments,
  unassignEmployeeFromDevice,
} from "../lib/employees/employeeDeviceAssignments.js";
import { requireMerchantOwner } from "../lib/employees/merchantOwnerAuth.js";

type DeviceEmployeeParams = { deviceId: string; employeeId: string };

function clientOrgIdPresent(request: FastifyRequest): boolean {
  const body = request.body as Record<string, unknown> | undefined;
  const query = request.query as Record<string, unknown> | undefined;
  return Boolean(
    (body && typeof body === "object" && body.orgId != null) ||
      (query && typeof query === "object" && query.orgId != null),
  );
}

async function ownerOrFail(request: FastifyRequest, reply: FastifyReply) {
  if (clientOrgIdPresent(request)) {
    reply.code(403);
    return { actor: null, body: { ok: false, code: "forbidden_field", message: "orgId is not allowed." } };
  }
  const auth = await requireMerchantOwner({ authorization: request.headers.authorization });
  if (!auth.ok) {
    reply.code(auth.statusCode);
    return { actor: null, body: { ok: false, code: auth.code, message: auth.message } };
  }
  return { actor: auth.actor, body: null };
}

function failure(
  reply: FastifyReply,
  result: { statusCode: number; code: string; message: string },
) {
  reply.code(result.statusCode);
  return { ok: false, code: result.code, message: result.message };
}

export async function registerPortalEmployeeDeviceRoutes(app: FastifyInstance) {
  app.get<{ Params: { deviceId: string } }>(
    "/portal/devices/:deviceId/employees",
    async (request, reply) => {
      const owner = await ownerOrFail(request, reply);
      if (!owner.actor) return owner.body;
      const result = await listDeviceEmployeeAssignments({
        actor: owner.actor,
        deviceId: request.params.deviceId,
      });
      if (!result.ok) return failure(reply, result);
      return result;
    },
  );

  app.get<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId/devices",
    async (request, reply) => {
      const owner = await ownerOrFail(request, reply);
      if (!owner.actor) return owner.body;
      const result = await listEmployeeDeviceAssignments({
        actor: owner.actor,
        employeeId: request.params.employeeId,
      });
      if (!result.ok) return failure(reply, result);
      return result;
    },
  );

  app.put<{ Params: DeviceEmployeeParams }>(
    "/portal/devices/:deviceId/employees/:employeeId",
    async (request, reply) => {
      const owner = await ownerOrFail(request, reply);
      if (!owner.actor) return owner.body;
      const result = await assignEmployeeToDevice({
        actor: owner.actor,
        employeeId: request.params.employeeId,
        deviceId: request.params.deviceId,
      });
      if (!result.ok) return failure(reply, result);
      reply.code(result.created ? 201 : 200);
      return result;
    },
  );

  app.delete<{ Params: DeviceEmployeeParams }>(
    "/portal/devices/:deviceId/employees/:employeeId",
    async (request, reply) => {
      const owner = await ownerOrFail(request, reply);
      if (!owner.actor) return owner.body;
      const result = await unassignEmployeeFromDevice({
        actor: owner.actor,
        employeeId: request.params.employeeId,
        deviceId: request.params.deviceId,
      });
      if (!result.ok) return failure(reply, result);
      return result;
    },
  );
}
