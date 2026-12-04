/**
 * EMP.DEVICE.1 — Employee ↔ POS device assignments.
 *
 * - Only the verified organization owner (EMP.OWNER.1) manages assignments.
 * - Employee, device and actor must belong to the same organization; foreign
 *   ids answer 404 (no cross-org existence disclosure).
 * - New assignments require an active employee and a licensed, active,
 *   non-archived device (same rule as POS device authentication).
 * - Unassigning revokes the employee's live sessions on that device.
 * - No implicit access: an employee without an active assignment cannot use
 *   a device (directory, login and session checks all consult this module).
 * - Never touches licenses, seats, device activation or permissions.
 *
 * The store is injectable so the policy is unit-testable without a database.
 */

import { and, asc, eq, isNull } from "drizzle-orm";

import { db } from "../../db/client.js";
import { devices } from "../../db/schema/devices.js";
import { employeeDeviceAssignments } from "../../db/schema/employeeDeviceAssignments.js";
import { employeeSessions, employees } from "../../db/schema/employees.js";
import { licenses } from "../../db/schema/licenses.js";
import { evaluateDevicePosAccess } from "../deviceAccessPolicy.js";
import { recordEmployeeManagementEvent } from "./employeeAudit.js";
import type { MerchantOwnerActor } from "./merchantOwnerAuth.js";

export const ASSIGNMENT_REVOKED_SESSION_REASON = "device_assignment_revoked";

export type AssignmentEmployee = {
  id: string;
  orgId: string;
  displayName: string;
  role: string;
  status: string;
  deactivatedAt: Date | null;
};

export type AssignmentDevice = {
  id: string;
  orgId: string;
  name: string;
  status: string;
  licenseId: string | null;
  archivedAt: Date | null;
  stationCode: string | null;
};

export type AssignmentLicense = { id: string; orgId: string; status: string };

export type ActiveAssignment = {
  id: string;
  orgId: string;
  employeeId: string;
  deviceId: string;
  assignedAt: Date;
};

export type EmployeeDeviceAssignmentStore = {
  findEmployee(employeeId: string): Promise<AssignmentEmployee | null>;
  findDevice(deviceId: string): Promise<AssignmentDevice | null>;
  findLicense(licenseId: string): Promise<AssignmentLicense | null>;
  findActiveAssignment(input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
  }): Promise<ActiveAssignment | null>;
  /** Insert-if-absent for the active pair; returns the active row. */
  insertAssignment(input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
    assignedByCustomerId: string;
  }): Promise<ActiveAssignment>;
  /**
   * Atomically revokes the active assignment and the employee's live sessions
   * on that device. Returns null when no active assignment existed.
   */
  revokeAssignment(input: {
    orgId: string;
    employeeId: string;
    deviceId: string;
    revokedByCustomerId: string;
    reason: string;
  }): Promise<{ sessionsRevoked: number } | null>;
  listActiveForDevice(orgId: string, deviceId: string): Promise<ActiveAssignment[]>;
  listActiveForEmployee(orgId: string, employeeId: string): Promise<ActiveAssignment[]>;
  audit(input: {
    orgId: string;
    actorId: string;
    employeeId: string;
    deviceId: string;
    action: "employee.device_assigned" | "employee.device_unassigned";
    metadata?: Record<string, unknown>;
  }): Promise<void>;
};

export type AssignmentFailure = {
  ok: false;
  statusCode: 400 | 403 | 404 | 409;
  code:
    | "OWNER_REQUIRED"
    | "INVALID_ID"
    | "EMPLOYEE_NOT_FOUND"
    | "DEVICE_NOT_FOUND"
    | "EMPLOYEE_INACTIVE"
    | "DEVICE_NOT_ASSIGNABLE"
    | "ASSIGNMENT_NOT_FOUND";
  message: string;
};

function fail(
  statusCode: AssignmentFailure["statusCode"],
  code: AssignmentFailure["code"],
  message: string,
): AssignmentFailure {
  return { ok: false, statusCode, code, message };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normId(value: unknown): string | null {
  const s = String(value ?? "").trim();
  return UUID_RE.test(s) ? s : null;
}

/** Only an EMP.OWNER.1-verified owner may manage assignments. */
export function isAssignmentManager(actor: unknown): actor is MerchantOwnerActor {
  const a = actor as Partial<MerchantOwnerActor> | null;
  return Boolean(
    a &&
      a.actorType === "merchant_owner" &&
      a.ownership === "organization_owner" &&
      typeof a.orgId === "string" &&
      a.orgId &&
      typeof a.customerId === "string" &&
      a.customerId,
  );
}

export function isEmployeeActive(employee: AssignmentEmployee | null): boolean {
  return Boolean(
    employee &&
      String(employee.status).toLowerCase() === "active" &&
      !employee.deactivatedAt,
  );
}

/** Pure: may this device receive NEW assignments for `orgId`? */
export function evaluateDeviceAssignability(input: {
  orgId: string;
  device: AssignmentDevice | null;
  license: AssignmentLicense | null;
}): { ok: true } | { ok: false; reason: string } {
  const { device, license } = input;
  if (!device || device.orgId !== input.orgId) return { ok: false, reason: "DEVICE_NOT_FOUND" };
  if (device.archivedAt) return { ok: false, reason: "DEVICE_ARCHIVED" };
  if (!license) return { ok: false, reason: "DEVICE_NOT_BOUND" };
  if (String(license.status) !== "active") return { ok: false, reason: "LICENSE_INACTIVE" };
  const access = evaluateDevicePosAccess({
    device: { orgId: device.orgId, status: device.status, licenseId: device.licenseId },
    license: { id: String(license.id), orgId: String(license.orgId) },
  });
  if (!access.allowed) return { ok: false, reason: access.code };
  return { ok: true };
}

async function loadScoped(
  store: EmployeeDeviceAssignmentStore,
  orgId: string,
  employeeId: string,
  deviceId: string,
): Promise<
  | AssignmentFailure
  | { ok: true; employee: AssignmentEmployee; device: AssignmentDevice }
> {
  const [employee, device] = await Promise.all([
    store.findEmployee(employeeId),
    store.findDevice(deviceId),
  ]);
  if (!employee || employee.orgId !== orgId) {
    return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  }
  if (!device || device.orgId !== orgId) {
    return fail(404, "DEVICE_NOT_FOUND", "Device not found.");
  }
  return { ok: true, employee, device };
}

function publicAssignment(a: ActiveAssignment) {
  return {
    id: a.id,
    employeeId: a.employeeId,
    deviceId: a.deviceId,
    assignedAt: a.assignedAt.toISOString(),
  };
}

export async function assignEmployeeToDevice(
  input: { actor: unknown; employeeId: unknown; deviceId: unknown },
  store: EmployeeDeviceAssignmentStore = dbEmployeeDeviceAssignmentStore,
) {
  if (!isAssignmentManager(input.actor)) {
    return fail(403, "OWNER_REQUIRED", "Only the organization owner can manage device assignments.");
  }
  const actor = input.actor;
  const employeeId = normId(input.employeeId);
  const deviceId = normId(input.deviceId);
  if (!employeeId || !deviceId) return fail(400, "INVALID_ID", "Invalid employee or device id.");

  const scoped = await loadScoped(store, actor.orgId, employeeId, deviceId);
  if (!scoped.ok) return scoped;
  if (!isEmployeeActive(scoped.employee)) {
    return fail(409, "EMPLOYEE_INACTIVE", "Inactive employees cannot be assigned to devices.");
  }
  const license = scoped.device.licenseId
    ? await store.findLicense(scoped.device.licenseId)
    : null;
  const assignable = evaluateDeviceAssignability({
    orgId: actor.orgId,
    device: scoped.device,
    license,
  });
  if (!assignable.ok) {
    return fail(
      409,
      "DEVICE_NOT_ASSIGNABLE",
      `Device cannot receive employee assignments (${assignable.reason}).`,
    );
  }

  const existing = await store.findActiveAssignment({ orgId: actor.orgId, employeeId, deviceId });
  if (existing) {
    return { ok: true as const, created: false, assignment: publicAssignment(existing) };
  }
  const row = await store.insertAssignment({
    orgId: actor.orgId,
    employeeId,
    deviceId,
    assignedByCustomerId: actor.customerId,
  });
  await store.audit({
    orgId: actor.orgId,
    actorId: actor.customerId,
    employeeId,
    deviceId,
    action: "employee.device_assigned",
  });
  return { ok: true as const, created: true, assignment: publicAssignment(row) };
}

export async function unassignEmployeeFromDevice(
  input: { actor: unknown; employeeId: unknown; deviceId: unknown },
  store: EmployeeDeviceAssignmentStore = dbEmployeeDeviceAssignmentStore,
) {
  if (!isAssignmentManager(input.actor)) {
    return fail(403, "OWNER_REQUIRED", "Only the organization owner can manage device assignments.");
  }
  const actor = input.actor;
  const employeeId = normId(input.employeeId);
  const deviceId = normId(input.deviceId);
  if (!employeeId || !deviceId) return fail(400, "INVALID_ID", "Invalid employee or device id.");

  // Unassigning is allowed for inactive employees / revoked devices (cleanup).
  const scoped = await loadScoped(store, actor.orgId, employeeId, deviceId);
  if (!scoped.ok) return scoped;

  const revoked = await store.revokeAssignment({
    orgId: actor.orgId,
    employeeId,
    deviceId,
    revokedByCustomerId: actor.customerId,
    reason: "owner_unassigned",
  });
  if (!revoked) return fail(404, "ASSIGNMENT_NOT_FOUND", "Employee is not assigned to this device.");
  await store.audit({
    orgId: actor.orgId,
    actorId: actor.customerId,
    employeeId,
    deviceId,
    action: "employee.device_unassigned",
    metadata: { sessionsRevoked: revoked.sessionsRevoked },
  });
  return { ok: true as const, sessionsRevoked: revoked.sessionsRevoked };
}

export async function listDeviceEmployeeAssignments(
  input: { actor: unknown; deviceId: unknown },
  store: EmployeeDeviceAssignmentStore = dbEmployeeDeviceAssignmentStore,
) {
  if (!isAssignmentManager(input.actor)) {
    return fail(403, "OWNER_REQUIRED", "Only the organization owner can manage device assignments.");
  }
  const actor = input.actor;
  const deviceId = normId(input.deviceId);
  if (!deviceId) return fail(400, "INVALID_ID", "Invalid device id.");
  const device = await store.findDevice(deviceId);
  if (!device || device.orgId !== actor.orgId) return fail(404, "DEVICE_NOT_FOUND", "Device not found.");
  const rows = await store.listActiveForDevice(actor.orgId, deviceId);
  return { ok: true as const, deviceId, assignments: rows.map(publicAssignment) };
}

export async function listEmployeeDeviceAssignments(
  input: { actor: unknown; employeeId: unknown },
  store: EmployeeDeviceAssignmentStore = dbEmployeeDeviceAssignmentStore,
) {
  if (!isAssignmentManager(input.actor)) {
    return fail(403, "OWNER_REQUIRED", "Only the organization owner can manage device assignments.");
  }
  const actor = input.actor;
  const employeeId = normId(input.employeeId);
  if (!employeeId) return fail(400, "INVALID_ID", "Invalid employee id.");
  const employee = await store.findEmployee(employeeId);
  if (!employee || employee.orgId !== actor.orgId) {
    return fail(404, "EMPLOYEE_NOT_FOUND", "Employee not found.");
  }
  const rows = await store.listActiveForEmployee(actor.orgId, employeeId);
  return { ok: true as const, employeeId, assignments: rows.map(publicAssignment) };
}

/**
 * Enforcement check used by POS directory / login / session validation.
 * Default deny: missing ids or any store error → false (caller fails closed).
 */
export async function isEmployeeAssignedToDevice(
  input: { orgId: string; employeeId: string; deviceId: string },
  store: Pick<EmployeeDeviceAssignmentStore, "findActiveAssignment"> = dbEmployeeDeviceAssignmentStore,
): Promise<boolean> {
  if (!input.orgId || !input.employeeId || !input.deviceId) return false;
  try {
    const row = await store.findActiveAssignment(input);
    return Boolean(
      row &&
        row.orgId === input.orgId &&
        row.employeeId === input.employeeId &&
        row.deviceId === input.deviceId,
    );
  } catch {
    return false;
  }
}

const activeAssignmentColumns = {
  id: employeeDeviceAssignments.id,
  orgId: employeeDeviceAssignments.orgId,
  employeeId: employeeDeviceAssignments.employeeId,
  deviceId: employeeDeviceAssignments.deviceId,
  assignedAt: employeeDeviceAssignments.assignedAt,
};

export const dbEmployeeDeviceAssignmentStore: EmployeeDeviceAssignmentStore = {
  async findEmployee(employeeId) {
    const [row] = await db
      .select({
        id: employees.id,
        orgId: employees.orgId,
        displayName: employees.displayName,
        role: employees.role,
        status: employees.status,
        deactivatedAt: employees.deactivatedAt,
      })
      .from(employees)
      .where(eq(employees.id, employeeId))
      .limit(1);
    return row ?? null;
  },
  async findDevice(deviceId) {
    const [row] = await db
      .select({
        id: devices.id,
        orgId: devices.orgId,
        name: devices.name,
        status: devices.status,
        licenseId: devices.licenseId,
        archivedAt: devices.archivedAt,
        stationCode: devices.stationCode,
      })
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);
    return row ?? null;
  },
  async findLicense(licenseId) {
    const [row] = await db
      .select({ id: licenses.id, orgId: licenses.orgId, status: licenses.status })
      .from(licenses)
      .where(eq(licenses.id, licenseId))
      .limit(1);
    return row ?? null;
  },
  async findActiveAssignment(input) {
    const [row] = await db
      .select(activeAssignmentColumns)
      .from(employeeDeviceAssignments)
      .where(
        and(
          eq(employeeDeviceAssignments.orgId, input.orgId),
          eq(employeeDeviceAssignments.employeeId, input.employeeId),
          eq(employeeDeviceAssignments.deviceId, input.deviceId),
          isNull(employeeDeviceAssignments.revokedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  },
  async insertAssignment(input) {
    await db
      .insert(employeeDeviceAssignments)
      .values({
        orgId: input.orgId,
        employeeId: input.employeeId,
        deviceId: input.deviceId,
        assignedByCustomerId: input.assignedByCustomerId,
      })
      .onConflictDoNothing();
    const row = await dbEmployeeDeviceAssignmentStore.findActiveAssignment(input);
    if (!row) throw new Error("EMP.DEVICE.1: assignment insert did not persist");
    return row;
  },
  async revokeAssignment(input) {
    return db.transaction(async (tx) => {
      const now = new Date();
      const revoked = await tx
        .update(employeeDeviceAssignments)
        .set({
          revokedAt: now,
          revokedByCustomerId: input.revokedByCustomerId,
          revocationReason: input.reason,
        })
        .where(
          and(
            eq(employeeDeviceAssignments.orgId, input.orgId),
            eq(employeeDeviceAssignments.employeeId, input.employeeId),
            eq(employeeDeviceAssignments.deviceId, input.deviceId),
            isNull(employeeDeviceAssignments.revokedAt),
          ),
        )
        .returning({ id: employeeDeviceAssignments.id });
      if (revoked.length === 0) return null;
      const sessions = await tx
        .update(employeeSessions)
        .set({ revokedAt: now, revocationReason: ASSIGNMENT_REVOKED_SESSION_REASON })
        .where(
          and(
            eq(employeeSessions.orgId, input.orgId),
            eq(employeeSessions.employeeId, input.employeeId),
            eq(employeeSessions.deviceId, input.deviceId),
            isNull(employeeSessions.revokedAt),
          ),
        )
        .returning({ id: employeeSessions.id });
      return { sessionsRevoked: sessions.length };
    });
  },
  async listActiveForDevice(orgId, deviceId) {
    return db
      .select(activeAssignmentColumns)
      .from(employeeDeviceAssignments)
      .where(
        and(
          eq(employeeDeviceAssignments.orgId, orgId),
          eq(employeeDeviceAssignments.deviceId, deviceId),
          isNull(employeeDeviceAssignments.revokedAt),
        ),
      )
      .orderBy(asc(employeeDeviceAssignments.assignedAt));
  },
  async listActiveForEmployee(orgId, employeeId) {
    return db
      .select(activeAssignmentColumns)
      .from(employeeDeviceAssignments)
      .where(
        and(
          eq(employeeDeviceAssignments.orgId, orgId),
          eq(employeeDeviceAssignments.employeeId, employeeId),
          isNull(employeeDeviceAssignments.revokedAt),
        ),
      )
      .orderBy(asc(employeeDeviceAssignments.assignedAt));
  },
  async audit(input) {
    await recordEmployeeManagementEvent({
      orgId: input.orgId,
      targetEmployeeId: input.employeeId,
      actorType: "merchant_owner",
      actorId: input.actorId,
      deviceId: input.deviceId,
      action: input.action,
      metadata: input.metadata,
    });
  },
};
