/**
 * EMP.1b.3 — Portal merchant-owner employee management API.
 */

import type { FastifyInstance, FastifyRequest } from "fastify";

import {
  createEmployee,
  deactivateEmployee,
  getEmployeeForOrg,
  listEmployeesForOrg,
  reactivateEmployee,
  resetEmployeePin,
  setEmployeePermissionOverrides,
  updateEmployee,
} from "../lib/employees/employeeManagementService.js";
import { requireMerchantOwner } from "../lib/employees/merchantOwnerAuth.js";

function redactBody(body: Record<string, unknown>) {
  const copy = { ...body };
  if ("pin" in copy) copy.pin = "[redacted]";
  return copy;
}

function forbidClientOrgId(body: unknown): boolean {
  return Boolean(
    body &&
      typeof body === "object" &&
      "orgId" in (body as Record<string, unknown>) &&
      (body as Record<string, unknown>).orgId != null,
  );
}

async function ownerOrReply(request: FastifyRequest, reply: {
  code: (n: number) => unknown;
}) {
  const auth = await requireMerchantOwner({
    authorization: request.headers.authorization,
  });
  if (!auth.ok) {
    reply.code(auth.statusCode);
    return { error: auth, actor: null };
  }
  return { error: null, actor: auth.actor };
}

export async function registerPortalEmployeeRoutes(app: FastifyInstance) {
  app.get("/portal/employees", async (request, reply) => {
    const { error, actor } = await ownerOrReply(request, reply);
    if (error) {
      return { ok: false, code: error.code, message: error.message };
    }
    const q = request.query as {
      search?: string;
      role?: string;
      status?: string;
      limit?: string;
      offset?: string;
      page?: string;
    };
    const limit = Number(q.limit) || 20;
    const page = Number(q.page);
    const offset =
      q.offset != null
        ? Number(q.offset)
        : Number.isFinite(page) && page > 0
          ? (Math.trunc(page) - 1) * limit
          : 0;
    const result = await listEmployeesForOrg({
      actor: actor!,
      search: q.search,
      role: q.role,
      status: q.status,
      limit,
      offset,
    });
    if (!result.ok) {
      reply.code(result.statusCode);
      return { ok: false, code: result.code, message: result.message };
    }
    return {
      ok: true,
      employees: result.employees,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
    };
  });

  app.post("/portal/employees", async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    request.log.info(
      { body: redactBody(body) },
      "POST /portal/employees",
    );
    if (forbidClientOrgId(body)) {
      reply.code(403);
      return { ok: false, code: "forbidden_field", message: "orgId is not allowed." };
    }
    const { error, actor } = await ownerOrReply(request, reply);
    if (error) {
      return { ok: false, code: error.code, message: error.message };
    }
    const result = await createEmployee({
      actor: actor!,
      displayName: body.displayName,
      role: body.role,
      pin: body.pin,
    });
    if (!result.ok) {
      reply.code(result.statusCode);
      return { ok: false, code: result.code, message: result.message };
    }
    reply.code(201);
    return { ok: true, employee: result.employee };
  });

  app.get<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId",
    async (request, reply) => {
      const { error, actor } = await ownerOrReply(request, reply);
      if (error) {
        return { ok: false, code: error.code, message: error.message };
      }
      const result = await getEmployeeForOrg({
        actor: actor!,
        employeeId: request.params.employeeId,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return {
        ok: true,
        employee: result.employee,
        overrides: result.overrides,
        permissions: result.permissions,
      };
    },
  );

  app.patch<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId",
    async (request, reply) => {
      const body = (request.body || {}) as Record<string, unknown>;
      if (forbidClientOrgId(body)) {
        reply.code(403);
        return { ok: false, code: "forbidden_field", message: "orgId is not allowed." };
      }
      const { error, actor } = await ownerOrReply(request, reply);
      if (error) {
        return { ok: false, code: error.code, message: error.message };
      }
      const result = await updateEmployee({
        actor: actor!,
        employeeId: request.params.employeeId,
        displayName: body.displayName,
        role: body.role,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, employee: result.employee };
    },
  );

  app.post<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId/deactivate",
    async (request, reply) => {
      const { error, actor } = await ownerOrReply(request, reply);
      if (error) {
        return { ok: false, code: error.code, message: error.message };
      }
      const result = await deactivateEmployee({
        actor: actor!,
        employeeId: request.params.employeeId,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, employee: result.employee };
    },
  );

  app.post<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId/reactivate",
    async (request, reply) => {
      const { error, actor } = await ownerOrReply(request, reply);
      if (error) {
        return { ok: false, code: error.code, message: error.message };
      }
      const result = await reactivateEmployee({
        actor: actor!,
        employeeId: request.params.employeeId,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, employee: result.employee };
    },
  );

  app.post<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId/reset-pin",
    async (request, reply) => {
      const body = (request.body || {}) as Record<string, unknown>;
      request.log.info(
        { body: redactBody(body), employeeId: request.params.employeeId },
        "POST /portal/employees/:employeeId/reset-pin",
      );
      const { error, actor } = await ownerOrReply(request, reply);
      if (error) {
        return { ok: false, code: error.code, message: error.message };
      }
      const result = await resetEmployeePin({
        actor: actor!,
        employeeId: request.params.employeeId,
        pin: body.pin,
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return { ok: true, rotatedAt: result.rotatedAt };
    },
  );

  app.put<{ Params: { employeeId: string } }>(
    "/portal/employees/:employeeId/permissions",
    async (request, reply) => {
      const body = (request.body || {}) as {
        overrides?: { permission: unknown; effect: unknown }[];
      };
      const { error, actor } = await ownerOrReply(request, reply);
      if (error) {
        return { ok: false, code: error.code, message: error.message };
      }
      const result = await setEmployeePermissionOverrides({
        actor: actor!,
        employeeId: request.params.employeeId,
        overrides: Array.isArray(body.overrides) ? body.overrides : [],
      });
      if (!result.ok) {
        reply.code(result.statusCode);
        return { ok: false, code: result.code, message: result.message };
      }
      return {
        ok: true,
        overrides: result.overrides,
        permissions: result.permissions,
      };
    },
  );
}
