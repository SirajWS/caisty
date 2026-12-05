/**
 * EMP.1f — Employee management from the POS (Users & Permissions).
 *
 * Authorization on every request, nothing cached:
 * 1. POS device auth (X-Device-Id / X-License-Key);
 * 2. a Cloud employee session bound to that device (Bearer token), whose
 *    permissions are resolved from the database;
 * 3. `employees.manage` (role-locked to ADMIN) for account changes,
 *    `permissions.manage` for permission overrides;
 * 4. POS policy: no changes to ADMIN accounts or to oneself, only CASHIER and
 *    MANAGER roles (`employeePosManagementPolicy.ts`).
 * The shared employee management service then applies the existing
 * owner-only rules, last-admin protection, escalation checks and audit
 * (actor `employee_admin`, with the POS device). Device assignment stays
 * owner-only (Business Portal).
 */

import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { db } from "../db/client.js";
import { employees } from "../db/schema/employees.js";
import { authorizeEmployeeSession } from "../lib/employees/employeeAuthMiddleware.js";
import {
  createEmployee,
  deactivateEmployee,
  getEmployeeForOrg,
  listEmployeesForOrg,
  reactivateEmployee,
  resetEmployeePin,
  setEmployeePermissionOverrides,
  updateEmployee,
  type ManagementActor,
} from "../lib/employees/employeeManagementService.js";
import {
  evaluatePosEmployeeManagement,
  evaluatePosRequestedRole,
  type PosEmployeeManagementOperation,
} from "../lib/employees/employeePosManagementPolicy.js";
import { describeRoleDefaults } from "../lib/employees/employeeRoleOverview.js";
import { isEmployeeRole } from "../lib/employees/employeeRoles.js";
import {
  assertDeviceAlreadyAuthenticated,
  createEmployeeAuthMiddlewareDeps,
} from "../lib/employees/employeeSessionStore.js";
import {
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../lib/posDeviceAuth.js";

type EmployeeAdminActor = Extract<ManagementActor, { actorType: "employee_admin" }>;
type Params = { employeeId: string };

const MANAGE = "employees.manage";
const PERMISSIONS = "permissions.manage";

function header(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function bearer(request: FastifyRequest): string | null {
  const value = String(request.headers.authorization || "");
  if (!value.toLowerCase().startsWith("bearer ")) return null;
  return value.slice("Bearer ".length).trim() || null;
}

function redactBody(body: Record<string, unknown>) {
  const copy = { ...body };
  if ("pin" in copy) copy.pin = "[redacted]";
  return copy;
}

export async function registerPosEmployeeManagementRoutes(app: FastifyInstance) {
  const authDeps = createEmployeeAuthMiddlewareDeps(assertDeviceAlreadyAuthenticated);

  /** Device + employee session + permission → employee_admin actor, or a reply. */
  async function requireEmployeeAdmin(
    request: FastifyRequest,
    reply: FastifyReply,
    permission: typeof MANAGE | typeof PERMISSIONS,
  ): Promise<{ actor: EmployeeAdminActor } | { failure: Record<string, unknown> }> {
    const q = (request.query || {}) as { deviceId?: string; licenseKey?: string };
    const auth = await authenticatePosDevice({
      deviceId: header(request, "x-device-id") ?? q.deviceId,
      licenseKey: header(request, "x-license-key") ?? q.licenseKey,
    });
    if (!auth.ok) {
      reply.code(auth.statusCode);
      return { failure: formatPosDeviceAuthFailure(auth) };
    }
    const session = await authorizeEmployeeSession(
      {
        bearerToken: bearer(request),
        deviceOrgId: auth.context.orgId,
        deviceId: auth.context.deviceId,
        requestId: request.id, // AUDIT.LOGIN.1
      },
      authDeps,
    );
    if (!session.ok) {
      reply.code(session.statusCode);
      return { failure: { ok: false, code: session.code, message: session.message } };
    }
    const ctx = session.context;
    if (
      !isEmployeeRole(ctx.role) ||
      !ctx.permissions.includes(MANAGE) ||
      !ctx.permissions.includes(permission)
    ) {
      reply.code(403);
      return {
        failure: {
          ok: false,
          code: "PERMISSION_DENIED",
          message: "This employee may not manage employees.",
        },
      };
    }
    return {
      actor: {
        actorType: "employee_admin",
        employeeId: ctx.employeeId,
        orgId: auth.context.orgId,
        role: ctx.role,
        deviceId: auth.context.deviceId,
      },
    };
  }

  /** Target of a POS change (same org), checked against the POS policy. */
  async function requireManageableTarget(
    reply: FastifyReply,
    actor: EmployeeAdminActor,
    employeeId: string,
    operation: PosEmployeeManagementOperation,
    requestedRole?: unknown,
  ): Promise<Record<string, unknown> | null> {
    const [target] = await db
      .select({ id: employees.id, role: employees.role })
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.orgId, actor.orgId)))
      .limit(1);
    if (!target) {
      reply.code(404);
      return { ok: false, code: "EMPLOYEE_NOT_FOUND", message: "Employee not found." };
    }
    const decision = evaluatePosEmployeeManagement({
      actorEmployeeId: actor.employeeId,
      target,
      operation,
      requestedRole,
    });
    if (!decision.allowed) {
      reply.code(decision.statusCode);
      return { ok: false, code: decision.code, message: decision.message };
    }
    return null;
  }

  function serviceFailure(
    reply: FastifyReply,
    result: { statusCode: number; code: string; message: string },
  ) {
    reply.code(result.statusCode);
    return { ok: false, code: result.code, message: result.message };
  }

  // EMP.1f.CLEANUP.1 — read-only role defaults for the POS Roles & Permissions
  // overview. Same gate as the permission editor; returns no employee data.
  app.get("/pos/employees/roles", async (request, reply) => {
    const gate = await requireEmployeeAdmin(request, reply, PERMISSIONS);
    if ("failure" in gate) return gate.failure;
    return { ok: true, ...describeRoleDefaults() };
  });

  app.get("/pos/employees/manage", async (request, reply) => {
    const gate = await requireEmployeeAdmin(request, reply, MANAGE);
    if ("failure" in gate) return gate.failure;
    const q = (request.query || {}) as Record<string, string | undefined>;
    const result = await listEmployeesForOrg({
      actor: gate.actor,
      search: q.search,
      status: q.status,
      limit: Number(q.limit) || 50,
      offset: Number(q.offset) || 0,
    });
    if (!result.ok) return serviceFailure(reply, result);
    return {
      ok: true,
      employees: result.employees,
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      actorEmployeeId: gate.actor.employeeId,
    };
  });

  app.post("/pos/employees/manage", async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    request.log.info({ body: redactBody(body) }, "POST /pos/employees/manage");
    const gate = await requireEmployeeAdmin(request, reply, MANAGE);
    if ("failure" in gate) return gate.failure;
    const role = evaluatePosRequestedRole(body.role);
    if (!role.allowed) return serviceFailure(reply, role);
    const result = await createEmployee({
      actor: gate.actor,
      displayName: body.displayName,
      role: body.role,
      pin: body.pin,
    });
    if (!result.ok) return serviceFailure(reply, result);
    reply.code(201);
    return { ok: true, employee: result.employee };
  });

  app.get<{ Params: Params }>("/pos/employees/manage/:employeeId", async (request, reply) => {
    const gate = await requireEmployeeAdmin(request, reply, MANAGE);
    if ("failure" in gate) return gate.failure;
    const result = await getEmployeeForOrg({
      actor: gate.actor,
      employeeId: request.params.employeeId,
    });
    if (!result.ok) return serviceFailure(reply, result);
    return {
      ok: true,
      employee: result.employee,
      overrides: result.overrides,
      permissions: result.permissions,
    };
  });

  app.patch<{ Params: Params }>("/pos/employees/manage/:employeeId", async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const gate = await requireEmployeeAdmin(request, reply, MANAGE);
    if ("failure" in gate) return gate.failure;
    const denied = await requireManageableTarget(
      reply,
      gate.actor,
      request.params.employeeId,
      "update",
      body.role,
    );
    if (denied) return denied;
    const result = await updateEmployee({
      actor: gate.actor,
      employeeId: request.params.employeeId,
      displayName: body.displayName,
      role: body.role,
    });
    if (!result.ok) return serviceFailure(reply, result);
    return { ok: true, employee: result.employee };
  });

  app.post<{ Params: Params }>(
    "/pos/employees/manage/:employeeId/deactivate",
    async (request, reply) => {
      const gate = await requireEmployeeAdmin(request, reply, MANAGE);
      if ("failure" in gate) return gate.failure;
      const denied = await requireManageableTarget(reply, gate.actor, request.params.employeeId, "deactivate");
      if (denied) return denied;
      const result = await deactivateEmployee({ actor: gate.actor, employeeId: request.params.employeeId });
      if (!result.ok) return serviceFailure(reply, result);
      return { ok: true, employee: result.employee };
    },
  );

  app.post<{ Params: Params }>(
    "/pos/employees/manage/:employeeId/reactivate",
    async (request, reply) => {
      const gate = await requireEmployeeAdmin(request, reply, MANAGE);
      if ("failure" in gate) return gate.failure;
      const denied = await requireManageableTarget(reply, gate.actor, request.params.employeeId, "reactivate");
      if (denied) return denied;
      const result = await reactivateEmployee({ actor: gate.actor, employeeId: request.params.employeeId });
      if (!result.ok) return serviceFailure(reply, result);
      return { ok: true, employee: result.employee };
    },
  );

  app.post<{ Params: Params }>(
    "/pos/employees/manage/:employeeId/reset-pin",
    async (request, reply) => {
      const body = (request.body || {}) as Record<string, unknown>;
      request.log.info(
        { body: redactBody(body), employeeId: request.params.employeeId },
        "POST /pos/employees/manage/:employeeId/reset-pin",
      );
      const gate = await requireEmployeeAdmin(request, reply, MANAGE);
      if ("failure" in gate) return gate.failure;
      const denied = await requireManageableTarget(reply, gate.actor, request.params.employeeId, "reset_pin");
      if (denied) return denied;
      const result = await resetEmployeePin({
        actor: gate.actor,
        employeeId: request.params.employeeId,
        pin: body.pin,
      });
      if (!result.ok) return serviceFailure(reply, result);
      return { ok: true, rotatedAt: result.rotatedAt };
    },
  );

  app.put<{ Params: Params }>(
    "/pos/employees/manage/:employeeId/permissions",
    async (request, reply) => {
      const body = (request.body || {}) as {
        overrides?: { permission: unknown; effect: unknown }[];
      };
      const gate = await requireEmployeeAdmin(request, reply, PERMISSIONS);
      if ("failure" in gate) return gate.failure;
      const denied = await requireManageableTarget(reply, gate.actor, request.params.employeeId, "permissions");
      if (denied) return denied;
      const result = await setEmployeePermissionOverrides({
        actor: gate.actor,
        employeeId: request.params.employeeId,
        overrides: Array.isArray(body.overrides) ? body.overrides : [],
      });
      if (!result.ok) return serviceFailure(reply, result);
      return { ok: true, overrides: result.overrides, permissions: result.permissions };
    },
  );
}
