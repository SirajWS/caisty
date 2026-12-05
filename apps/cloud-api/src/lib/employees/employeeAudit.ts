/**
 * EMP.1b.3 — Employee management audit events.
 * Never stores PINs, hashes, JWTs, or license keys.
 */

import { db } from "../../db/client.js";
import { employeeManagementEvents } from "../../db/schema/employees.js";

export const EMPLOYEE_AUDIT_ACTIONS = [
  "employee.created",
  "employee.updated",
  "employee.role_changed",
  "employee.permission_override_changed",
  "employee.deactivated",
  "employee.reactivated",
  "employee.pin_rotated",
  "employee.sessions_revoked",
  // EMP.DEVICE.1
  "employee.device_assigned",
  "employee.device_unassigned",
] as const;

export type EmployeeAuditAction = (typeof EMPLOYEE_AUDIT_ACTIONS)[number];

export type EmployeeAuditActorType = "merchant_owner" | "employee_admin";

export type EmployeeAuditInput = {
  orgId: string;
  targetEmployeeId: string | null;
  actorType: EmployeeAuditActorType;
  actorId: string;
  deviceId?: string | null;
  action: EmployeeAuditAction;
  metadata?: Record<string, unknown>;
};

const FORBIDDEN_META_KEYS = [
  "pin",
  "pinHash",
  "pin_hash",
  "token",
  "jwt",
  "licenseKey",
  "license_key",
  "password",
  "passwordHash",
  "secret",
];

export function sanitizeEmployeeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!metadata) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (FORBIDDEN_META_KEYS.some((f) => key.toLowerCase().includes(f.toLowerCase()))) {
      continue;
    }
    if (typeof value === "string" && value.length > 500) {
      out[key] = "[truncated]";
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function auditRecordContainsSecrets(
  record: Record<string, unknown>,
): boolean {
  const json = JSON.stringify(record).toLowerCase();
  return (
    json.includes("pin_hash") ||
    json.includes("pinhash") ||
    json.includes('"pin":') ||
    json.includes("bearer ") ||
    json.includes("licensekey")
  );
}

/** Lets callers write the audit row inside their own transaction. */
export type EmployeeAuditDbExecutor = Pick<typeof db, "insert">;

export async function recordEmployeeManagementEvent(
  input: EmployeeAuditInput,
  executor: EmployeeAuditDbExecutor = db,
): Promise<void> {
  await executor.insert(employeeManagementEvents).values({
    orgId: input.orgId,
    targetEmployeeId: input.targetEmployeeId,
    actorType: input.actorType,
    actorId: input.actorId,
    deviceId: input.deviceId ?? null,
    action: input.action,
    metadata: sanitizeEmployeeAuditMetadata(input.metadata),
  });
}
