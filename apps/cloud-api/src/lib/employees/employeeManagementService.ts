/**
 * EMP.1b.3 — Shared employee management service (Portal + future POS).
 * Never creates devices/licenses/seats. Never returns PIN hashes.
 */

import { and, count, desc, eq, ilike, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import { db } from "../../db/client.js";
import { employeeDeviceAssignments } from "../../db/schema/employeeDeviceAssignments.js";
import {
  employeeCredentials,
  employeePermissionOverrides,
  employeeSessions,
  employees,
  type EmployeeRole,
} from "../../db/schema/employees.js";
import {
  EMPLOYEE_PIN_ALGORITHM,
  hashEmployeePin,
  toCredentialPublicMeta,
} from "./employeeCredentials.js";
import { validateEmployeeDisplayName } from "./employeeDisplayNamePolicy.js";
import { evaluateLastAdminProtection } from "./employeeLastAdminPolicy.js";
import {
  describeEmployeePermissions,
  diffEmployeePermissionOverrides,
  isEmployeePermission,
  isOverridableEmployeePermission,
  resolveEmployeePermission,
  type EmployeePermissionDescription,
  type EmployeePermissionEffect,
  type EmployeePermissionOverrideInput,
} from "./employeePermissions.js";
import { validateEmployeePinInput } from "./employeePinPolicy.js";
import { toPublicEmployee, type PublicEmployee } from "./employeePublic.js";
import { isEmployeeRole } from "./employeeRoles.js";
import {
  recordEmployeeManagementEvent,
  type EmployeeAuditDbExecutor,
} from "./employeeAudit.js";
import type { MerchantOwnerActor } from "./merchantOwnerAuth.js";

export type ManagementActor =
  | MerchantOwnerActor
  | {
      actorType: "employee_admin";
      employeeId: string;
      orgId: string;
      role: EmployeeRole;
      /** EMP.1f — POS device the employee ADMIN acted from (audit only). */
      deviceId?: string | null;
    };

export type EmployeeManagementFailure = {
  ok: false;
  statusCode: 400 | 403 | 404 | 409 | 422;
  code: string;
  message: string;
};

function fail(
  statusCode: EmployeeManagementFailure["statusCode"],
  code: string,
  message: string,
): EmployeeManagementFailure {
  return { ok: false, statusCode, code, message };
}

async function countActiveAdmins(orgId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(employees)
    .where(
      and(
        eq(employees.orgId, orgId),
        eq(employees.status, "active"),
        eq(employees.role, "ADMIN"),
        isNull(employees.deactivatedAt),
      ),
    );
  return Number(row?.value || 0);
}

async function revokeAllSessionsForEmployee(input: {
  orgId: string;
  employeeId: string;
  reason: string;
}): Promise<number> {
  const rows = await db
    .update(employeeSessions)
    .set({
      revokedAt: new Date(),
      revocationReason: input.reason,
    })
    .where(
      and(
        eq(employeeSessions.orgId, input.orgId),
        eq(employeeSessions.employeeId, input.employeeId),
        isNull(employeeSessions.revokedAt),
      ),
    )
    .returning({ id: employeeSessions.id });
  return rows.length;
}

async function audit(
  actor: ManagementActor,
  action: Parameters<typeof recordEmployeeManagementEvent>[0]["action"],
  targetEmployeeId: string | null,
  metadata?: Record<string, unknown>,
  executor?: EmployeeAuditDbExecutor,
) {
  await recordEmployeeManagementEvent(
    {
      orgId: actor.orgId,
      targetEmployeeId,
      actorType: actor.actorType,
      actorId:
        actor.actorType === "merchant_owner" ? actor.customerId : actor.employeeId,
      deviceId: actor.actorType === "employee_admin" ? actor.deviceId ?? null : null,
      action,
      metadata,
    },
    executor,
  );
}

export type ListedEmployee = PublicEmployee & {
  credential: ReturnType<typeof toCredentialPublicMeta>;
};

export async function listEmployeesForOrg(input: {
  actor: ManagementActor;
  search?: string;
  role?: string;
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<
  | {
      ok: true;
      employees: ListedEmployee[];
      total: number;
      limit: number;
      offset: number;
    }
  | EmployeeManagementFailure
> {
  const orgId = input.actor.orgId;
  const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 50);
  const offset = Math.max(Number(input.offset) || 0, 0);

  const conditions = [eq(employees.orgId, orgId)];
  if (input.search?.trim()) {
    conditions.push(ilike(employees.displayName, `%${input.search.trim()}%`));
  }
  if (input.role && isEmployeeRole(input.role)) {
    conditions.push(eq(employees.role, input.role));
  }
  if (input.status === "active" || input.status === "inactive") {
    conditions.push(eq(employees.status, input.status));
  }

  const whereClause = and(...conditions);
  const [totalRow] = await db
    .select({ value: count() })
    .from(employees)
    .where(whereClause);
  const rows = await db
    .select()
    .from(employees)
    .where(whereClause)
    .orderBy(desc(employees.updatedAt), desc(employees.id))
    .limit(limit)
    .offset(offset);

  const out: ListedEmployee[] = [];
  for (const row of rows) {
    const pub = toPublicEmployee(row);
    if (!pub) continue;
    const [cred] = await db
      .select()
      .from(employeeCredentials)
      .where(eq(employeeCredentials.employeeId, row.id))
      .limit(1);
    out.push({
      ...pub,
      credential: toCredentialPublicMeta({
        pinHash: cred?.pinHash,
        pinAlgorithm: cred?.pinAlgorithm,
        rotatedAt: cred?.rotatedAt,
        revokedAt: cred?.revokedAt,
      }),
    });
  }

  return {
    ok: true,
    employees: out,
    total: Number(totalRow?.value || 0),
    limit,
    offset,
  };
}

export async function getEmployeeForOrg(input: {
  actor: ManagementActor;
  employeeId: string;
}): Promise<
  | {
      ok: true;
      employee: ListedEmployee;
      overrides: EmployeePermissionOverrideInput[];
      permissions: EmployeePermissionDescription[];
    }
  | EmployeeManagementFailure
> {
  const [row] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .limit(1);
  if (!row) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  const pub = toPublicEmployee(row);
  if (!pub) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  const [cred] = await db
    .select()
    .from(employeeCredentials)
    .where(eq(employeeCredentials.employeeId, row.id))
    .limit(1);
  const overrides = await db
    .select({
      permission: employeePermissionOverrides.permission,
      effect: employeePermissionOverrides.effect,
    })
    .from(employeePermissionOverrides)
    .where(
      and(
        eq(employeePermissionOverrides.employeeId, row.id),
        eq(employeePermissionOverrides.orgId, row.orgId),
      ),
    );
  return {
    ok: true,
    permissions: describeEmployeePermissions({
      orgId: row.orgId,
      role: row.role,
      status: row.status,
      overrides,
    }),
    employee: {
      ...pub,
      credential: toCredentialPublicMeta({
        pinHash: cred?.pinHash,
        pinAlgorithm: cred?.pinAlgorithm,
        rotatedAt: cred?.rotatedAt,
        revokedAt: cred?.revokedAt,
      }),
    },
    overrides,
  };
}

export async function createEmployee(input: {
  actor: ManagementActor;
  displayName: unknown;
  role: unknown;
  pin: unknown;
}): Promise<{ ok: true; employee: PublicEmployee } | EmployeeManagementFailure> {
  const name = validateEmployeeDisplayName(input.displayName);
  if (!name.ok) {
    return fail(400, "INVALID_DISPLAY_NAME", "Display name is invalid.");
  }
  if (!isEmployeeRole(input.role)) {
    return fail(400, "INVALID_ROLE", "Employee role is invalid.");
  }
  if (input.role === "ADMIN" && input.actor.actorType !== "merchant_owner") {
    return fail(
      403,
      "ADMIN_CREATE_FORBIDDEN",
      "Only the merchant-owner can create employee ADMIN accounts.",
    );
  }
  const pin = validateEmployeePinInput(input.pin);
  if (!pin.ok) {
    return fail(400, "INVALID_PIN", "PIN format is invalid.");
  }

  const hashed = await hashEmployeePin(pin.pin);
  const employeeId = randomUUID();

  try {
    const created = await db.transaction(async (tx) => {
      const [emp] = await tx
        .insert(employees)
        .values({
          id: employeeId,
          orgId: input.actor.orgId,
          displayName: name.displayName,
          role: input.role,
          status: "active",
        })
        .returning();
      await tx.insert(employeeCredentials).values({
        employeeId,
        orgId: input.actor.orgId,
        pinHash: hashed.pinHash,
        pinAlgorithm: EMPLOYEE_PIN_ALGORITHM,
      });
      return emp!;
    });

    const pub = toPublicEmployee(created);
    if (!pub) {
      return fail(422, "EMPLOYEE_INVALID", "Employee created but invalid.");
    }
    await audit(input.actor, "employee.created", employeeId, {
      role: input.role,
      displayName: name.displayName,
    });
    return { ok: true, employee: pub };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("uq_employees_org_lower_display_active")) {
      return fail(409, "DISPLAY_NAME_CONFLICT", "Display name already in use.");
    }
    throw err;
  }
}

export async function updateEmployee(input: {
  actor: ManagementActor;
  employeeId: string;
  displayName?: unknown;
  role?: unknown;
}): Promise<{ ok: true; employee: PublicEmployee } | EmployeeManagementFailure> {
  const [existing] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .limit(1);
  if (!existing) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");

  const patch: {
    displayName?: string;
    role?: EmployeeRole;
    updatedAt: Date;
  } = { updatedAt: new Date() };

  if (input.displayName !== undefined) {
    const name = validateEmployeeDisplayName(input.displayName);
    if (!name.ok) {
      return fail(400, "INVALID_DISPLAY_NAME", "Display name is invalid.");
    }
    patch.displayName = name.displayName;
  }

  let roleChanged = false;
  if (input.role !== undefined) {
    if (!isEmployeeRole(input.role)) {
      return fail(400, "INVALID_ROLE", "Employee role is invalid.");
    }
    if (input.role === "ADMIN" && input.actor.actorType !== "merchant_owner") {
      return fail(
        403,
        "ADMIN_ASSIGN_FORBIDDEN",
        "Only the merchant-owner can assign the ADMIN role.",
      );
    }
    if (existing.role === "ADMIN" && input.role !== "ADMIN") {
      const activeAdmins = await countActiveAdmins(input.actor.orgId);
      const gate = evaluateLastAdminProtection({
        actorType: input.actor.actorType,
        activeAdminCountBefore: activeAdmins,
        targetIsActiveAdmin:
          existing.status === "active" && !existing.deactivatedAt,
        operation: "demote_from_admin",
      });
      if (!gate.allowed) {
        return fail(409, gate.code, gate.message);
      }
    }
    if (existing.role !== input.role) {
      roleChanged = true;
      patch.role = input.role;
    }
  }

  try {
    const [updated] = await db
      .update(employees)
      .set(patch)
      .where(
        and(
          eq(employees.id, input.employeeId),
          eq(employees.orgId, input.actor.orgId),
        ),
      )
      .returning();
    const pub = toPublicEmployee(updated!);
    if (!pub) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
    await audit(input.actor, "employee.updated", input.employeeId, {
      fields: Object.keys(patch).filter((k) => k !== "updatedAt"),
    });
    if (roleChanged) {
      await audit(input.actor, "employee.role_changed", input.employeeId, {
        from: existing.role,
        to: input.role,
      });
    }
    return { ok: true, employee: pub };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("uq_employees_org_lower_display_active")) {
      return fail(409, "DISPLAY_NAME_CONFLICT", "Display name already in use.");
    }
    throw err;
  }
}

export async function deactivateEmployee(input: {
  actor: ManagementActor;
  employeeId: string;
}): Promise<{ ok: true; employee: PublicEmployee } | EmployeeManagementFailure> {
  const [existing] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .limit(1);
  if (!existing) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  if (existing.status === "inactive") {
    const pub = toPublicEmployee(existing);
    if (!pub) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
    return { ok: true, employee: pub };
  }

  if (existing.role === "ADMIN") {
    const activeAdmins = await countActiveAdmins(input.actor.orgId);
    const gate = evaluateLastAdminProtection({
      actorType: input.actor.actorType,
      activeAdminCountBefore: activeAdmins,
      targetIsActiveAdmin: true,
      operation: "deactivate",
    });
    if (!gate.allowed) {
      return fail(409, gate.code, gate.message);
    }
  }

  const now = new Date();
  const result = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(employees)
      .set({
        status: "inactive",
        deactivatedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(employees.id, input.employeeId),
          eq(employees.orgId, input.actor.orgId),
        ),
      )
      .returning();
    const revoked = await tx
      .update(employeeSessions)
      .set({
        revokedAt: now,
        revocationReason: "employee_deactivated",
      })
      .where(
        and(
          eq(employeeSessions.orgId, input.actor.orgId),
          eq(employeeSessions.employeeId, input.employeeId),
          isNull(employeeSessions.revokedAt),
        ),
      )
      .returning({ id: employeeSessions.id });
    return { updated: updated!, revokedCount: revoked.length };
  });

  const pub = toPublicEmployee(result.updated);
  if (!pub) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  await audit(input.actor, "employee.deactivated", input.employeeId, {
    revokedSessions: result.revokedCount,
  });
  await audit(input.actor, "employee.sessions_revoked", input.employeeId, {
    reason: "employee_deactivated",
    count: result.revokedCount,
  });
  return { ok: true, employee: pub };
}

export async function reactivateEmployee(input: {
  actor: ManagementActor;
  employeeId: string;
}): Promise<{ ok: true; employee: PublicEmployee } | EmployeeManagementFailure> {
  const [existing] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .limit(1);
  if (!existing) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");

  if (
    existing.role === "ADMIN" &&
    input.actor.actorType !== "merchant_owner"
  ) {
    return fail(
      403,
      "ADMIN_REACTIVATE_FORBIDDEN",
      "Only the merchant-owner can reactivate employee ADMIN accounts.",
    );
  }

  const now = new Date();
  const [updated] = await db
    .update(employees)
    .set({
      status: "active",
      deactivatedAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .returning();

  // Intentionally do NOT restore revoked sessions.
  const pub = toPublicEmployee(updated!);
  if (!pub) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  await audit(input.actor, "employee.reactivated", input.employeeId, {
    requiresFreshLogin: true,
  });
  return { ok: true, employee: pub };
}

export async function resetEmployeePin(input: {
  actor: ManagementActor;
  employeeId: string;
  pin: unknown;
}): Promise<{ ok: true; rotatedAt: string } | EmployeeManagementFailure> {
  const [existing] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .limit(1);
  if (!existing) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");

  if (
    existing.role === "ADMIN" &&
    input.actor.actorType !== "merchant_owner"
  ) {
    return fail(
      403,
      "ADMIN_PIN_RESET_FORBIDDEN",
      "Only the merchant-owner can reset an employee ADMIN PIN.",
    );
  }

  const pin = validateEmployeePinInput(input.pin);
  if (!pin.ok) {
    return fail(400, "INVALID_PIN", "PIN format is invalid.");
  }
  const hashed = await hashEmployeePin(pin.pin);
  const now = new Date();

  const revokedCount = await db.transaction(async (tx) => {
    await tx
      .insert(employeeCredentials)
      .values({
        employeeId: input.employeeId,
        orgId: input.actor.orgId,
        pinHash: hashed.pinHash,
        pinAlgorithm: EMPLOYEE_PIN_ALGORITHM,
        rotatedAt: now,
        revokedAt: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: employeeCredentials.employeeId,
        set: {
          pinHash: hashed.pinHash,
          pinAlgorithm: EMPLOYEE_PIN_ALGORITHM,
          rotatedAt: now,
          revokedAt: null,
          updatedAt: now,
        },
      });
    const revoked = await tx
      .update(employeeSessions)
      .set({
        revokedAt: now,
        revocationReason: "credential_rotated",
      })
      .where(
        and(
          eq(employeeSessions.orgId, input.actor.orgId),
          eq(employeeSessions.employeeId, input.employeeId),
          isNull(employeeSessions.revokedAt),
        ),
      )
      .returning({ id: employeeSessions.id });
    return revoked.length;
  });

  await audit(input.actor, "employee.pin_rotated", input.employeeId, {
    revokedSessions: revokedCount,
  });
  await audit(input.actor, "employee.sessions_revoked", input.employeeId, {
    reason: "credential_rotated",
    count: revokedCount,
  });
  return { ok: true, rotatedAt: now.toISOString() };
}

export async function setEmployeePermissionOverrides(input: {
  actor: ManagementActor;
  employeeId: string;
  overrides: { permission: unknown; effect: unknown }[];
}): Promise<
  | {
      ok: true;
      overrides: EmployeePermissionOverrideInput[];
      permissions: EmployeePermissionDescription[];
    }
  | EmployeeManagementFailure
> {
  const [existing] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.id, input.employeeId),
        eq(employees.orgId, input.actor.orgId),
      ),
    )
    .limit(1);
  if (!existing) return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");

  const normalized: EmployeePermissionOverrideInput[] = [];
  const seen = new Set<string>();
  for (const o of input.overrides) {
    // EMP.PORTAL.2 — one entry per permission (the table is unique on it).
    if (typeof o.permission === "string" && seen.has(o.permission)) {
      return fail(400, "DUPLICATE_PERMISSION", "Each permission may appear only once.");
    }
    if (typeof o.permission === "string") seen.add(o.permission);
    if (!isEmployeePermission(o.permission)) {
      return fail(400, "UNKNOWN_PERMISSION", "Unknown permission.");
    }
    if (o.effect !== "allow" && o.effect !== "deny") {
      return fail(400, "INVALID_EFFECT", "Permission effect must be allow or deny.");
    }
    if (!isOverridableEmployeePermission(o.permission)) {
      return fail(
        403,
        "NOT_OVERRIDABLE",
        "Permission is role-locked and cannot be overridden.",
      );
    }
    const probe = resolveEmployeePermission({
      orgId: input.actor.orgId,
      employeeOrgId: existing.orgId,
      role: existing.role,
      status: existing.status,
      permission: o.permission,
      overrides: [{ permission: o.permission, effect: o.effect }],
      actor:
        input.actor.actorType === "employee_admin"
          ? {
              employeeId: input.actor.employeeId,
              targetEmployeeId: existing.id,
              role: input.actor.role,
            }
          : undefined,
    });
    if (
      o.effect === "allow" &&
      !probe.allowed &&
      (probe.reason === "denied_privilege_escalation" ||
        probe.reason === "denied_not_overridable")
    ) {
      return fail(403, "PRIVILEGE_ESCALATION", "Permission change is not allowed.");
    }
    normalized.push({
      permission: o.permission,
      effect: o.effect as EmployeePermissionEffect,
    });
  }

  // EMP.PORTAL.2 — replace overrides and record the exact before/after
  // changes atomically; the employee row lock serializes concurrent edits.
  await db.transaction(async (tx) => {
    await tx
      .select({ id: employees.id })
      .from(employees)
      .where(
        and(
          eq(employees.id, input.employeeId),
          eq(employees.orgId, input.actor.orgId),
        ),
      )
      .for("update");
    const before = await tx
      .select({
        permission: employeePermissionOverrides.permission,
        effect: employeePermissionOverrides.effect,
      })
      .from(employeePermissionOverrides)
      .where(
        and(
          eq(employeePermissionOverrides.employeeId, input.employeeId),
          eq(employeePermissionOverrides.orgId, input.actor.orgId),
        ),
      );
    const changes = diffEmployeePermissionOverrides(before, normalized);
    if (!changes.length) return;

    await tx
      .delete(employeePermissionOverrides)
      .where(
        and(
          eq(employeePermissionOverrides.employeeId, input.employeeId),
          eq(employeePermissionOverrides.orgId, input.actor.orgId),
        ),
      );
    if (normalized.length) {
      await tx.insert(employeePermissionOverrides).values(
        normalized.map((o) => ({
          employeeId: input.employeeId,
          orgId: input.actor.orgId,
          permission: o.permission,
          effect: o.effect,
        })),
      );
    }
    await audit(
      input.actor,
      "employee.permission_override_changed",
      input.employeeId,
      { overrideCount: normalized.length, changes },
      tx,
    );
  });

  return {
    ok: true,
    overrides: normalized,
    permissions: describeEmployeePermissions({
      orgId: existing.orgId,
      role: existing.role,
      status: existing.status,
      overrides: normalized,
    }),
  };
}

/**
 * POS login directory — active employees only, minimal fields.
 * EMP.DEVICE.1: only employees with an active assignment to `deviceId`.
 */
export async function listEmployeeDirectory(input: {
  orgId: string;
  deviceId: string;
}): Promise<{
  ok: true;
  employees: { id: string; displayName: string; role: EmployeeRole }[];
}> {
  if (!input.orgId || !input.deviceId) return { ok: true, employees: [] };
  const rows = await db
    .select({
      id: employees.id,
      displayName: employees.displayName,
      role: employees.role,
    })
    .from(employees)
    .innerJoin(
      employeeDeviceAssignments,
      and(
        eq(employeeDeviceAssignments.employeeId, employees.id),
        eq(employeeDeviceAssignments.orgId, input.orgId),
        eq(employeeDeviceAssignments.deviceId, input.deviceId),
        isNull(employeeDeviceAssignments.revokedAt),
      ),
    )
    .where(
      and(
        eq(employees.orgId, input.orgId),
        eq(employees.status, "active"),
        isNull(employees.deactivatedAt),
      ),
    )
    .orderBy(sql`lower(${employees.displayName})`);

  return {
    ok: true,
    employees: rows.map((r) => ({
      id: r.id,
      displayName: r.displayName,
      role: r.role,
    })),
  };
}

export { revokeAllSessionsForEmployee };
