/**
 * EMP.1b.1 — Public employee projection (safe for future APIs).
 * Credential hashes and algorithms are never included.
 */

import type { Employee, EmployeeRole, EmployeeStatus } from "../../db/schema/employees.js";
import { isEmployeeRole } from "./employeeRoles.js";

export type PublicEmployee = {
  id: string;
  orgId: string;
  displayName: string;
  role: EmployeeRole;
  status: EmployeeStatus;
  createdAt: string;
  updatedAt: string;
  deactivatedAt: string | null;
};

export type EmployeeLike = {
  id: string;
  orgId: string;
  displayName: string;
  role: string;
  status: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  deactivatedAt?: Date | string | null;
  /** Must never leak even if present on a joined row. */
  pinHash?: string | null;
  pinAlgorithm?: string | null;
  passwordHash?: string | null;
};

function iso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function toPublicEmployee(
  row: EmployeeLike | Employee,
): PublicEmployee | null {
  if (!isEmployeeRole(row.role)) return null;
  const status =
    String(row.status || "").toLowerCase() === "inactive"
      ? "inactive"
      : String(row.status || "").toLowerCase() === "active"
        ? "active"
        : null;
  if (!status) return null;
  const createdAt = iso(row.createdAt);
  const updatedAt = iso(row.updatedAt);
  if (!createdAt || !updatedAt) return null;
  return {
    id: String(row.id),
    orgId: String(row.orgId),
    displayName: String(row.displayName),
    role: row.role,
    status,
    createdAt,
    updatedAt,
    deactivatedAt: iso(row.deactivatedAt ?? null),
  };
}

/** Assert public objects never contain credential fields. */
export function publicEmployeeHasCredentialFields(
  value: Record<string, unknown>,
): boolean {
  const forbidden = [
    "pinHash",
    "pin_hash",
    "pinAlgorithm",
    "pin_algorithm",
    "passwordHash",
    "password_hash",
    "credential",
    "credentials",
  ];
  return forbidden.some((k) =>
    Object.prototype.hasOwnProperty.call(value, k),
  );
}
