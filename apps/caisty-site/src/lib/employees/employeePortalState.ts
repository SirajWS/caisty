/**
 * EMP.PORTAL.1b — pure helpers for the Employees page (validation, error
 * mapping, view rows). No network, no React: unit-testable.
 */

import { deviceDisplayLabel } from "../devices/deviceDisplayName";
import type { PortalDeviceManagementDevice } from "../devices/portalDeviceApi";
import {
  EMPLOYEE_ROLES,
  PortalEmployeeApiError,
  type EmployeeDeviceAssignment,
  type EmployeeRole,
  type PortalEmployee,
} from "./portalEmployeeApi";

export const DISPLAY_NAME_MAX = 80;
/** EMP.PIN.1 — employee PINs are exactly 4 digits (matches the Cloud policy). */
export const PIN_LENGTH = 4;
export const PIN_MIN = PIN_LENGTH;
export const PIN_MAX = PIN_LENGTH;

export type EmployeeFormErrorKey =
  | "errorNameRequired"
  | "errorNameTooLong"
  | "errorRoleInvalid"
  | "errorPinFormat"
  | "errorPinMismatch";

export function isEmployeeRole(value: unknown): value is EmployeeRole {
  return typeof value === "string" && (EMPLOYEE_ROLES as readonly string[]).includes(value);
}

/** Same rules as the Cloud PIN policy: 4–8 digits. */
export function validatePin(pin: string, confirm: string): EmployeeFormErrorKey | null {
  if (!/^\d+$/.test(pin) || pin.length < PIN_MIN || pin.length > PIN_MAX) return "errorPinFormat";
  if (pin !== confirm) return "errorPinMismatch";
  return null;
}

export function validateEmployeeForm(input: {
  mode: "create" | "edit";
  displayName: string;
  role: string;
  pin: string;
  pinConfirm: string;
}): EmployeeFormErrorKey | null {
  const name = input.displayName.trim();
  if (!name) return "errorNameRequired";
  if (name.length > DISPLAY_NAME_MAX) return "errorNameTooLong";
  if (!isEmployeeRole(input.role)) return "errorRoleInvalid";
  if (input.mode === "create") return validatePin(input.pin, input.pinConfirm);
  return null;
}

/** Translation key for a Cloud error; never shows raw server text. */
export type EmployeeErrorKey =
  | "errorSessionExpired"
  | "errorNetwork"
  | "errorOwnerOnly"
  | "errorOwnerUnassigned"
  | "errorUnavailable"
  | "errorNameConflict"
  | "errorNameInvalid"
  | "errorPinFormat"
  | "errorRoleInvalid"
  | "errorLastAdmin"
  | "errorNotFound"
  | "errorEmployeeInactive"
  | "errorDeviceNotAssignable"
  | "errorGeneric";

export function employeeErrorKey(err: unknown): EmployeeErrorKey {
  if (!(err instanceof PortalEmployeeApiError)) return "errorGeneric";
  switch (err.code) {
    case "UNAUTHORIZED":
    case "TOKEN_MISSING":
    case "TOKEN_INVALID":
      return "errorSessionExpired";
    case "NETWORK":
      return "errorNetwork";
    case "NOT_ORG_OWNER":
    case "OWNER_REQUIRED":
    case "PORTAL_INACTIVE":
    case "ORG_MISMATCH":
    case "CUSTOMER_NOT_FOUND":
      return "errorOwnerOnly";
    case "OWNER_UNASSIGNED":
      return "errorOwnerUnassigned";
    case "OWNERSHIP_UNAVAILABLE":
    case "SERVICE_UNAVAILABLE":
      return "errorUnavailable";
    case "DISPLAY_NAME_CONFLICT":
      return "errorNameConflict";
    case "INVALID_DISPLAY_NAME":
      return "errorNameInvalid";
    case "INVALID_PIN":
      return "errorPinFormat";
    case "INVALID_ROLE":
      return "errorRoleInvalid";
    case "LAST_ADMIN_PROTECTED":
      return "errorLastAdmin";
    case "EMPLOYEE_NOT_FOUND":
    case "DEVICE_NOT_FOUND":
    case "ASSIGNMENT_NOT_FOUND":
      return "errorNotFound";
    case "EMPLOYEE_INACTIVE":
      return "errorEmployeeInactive";
    case "DEVICE_NOT_ASSIGNABLE":
      return "errorDeviceNotAssignable";
  }
  if (err.httpStatus === 403) return "errorOwnerOnly";
  if (err.httpStatus >= 500) return "errorUnavailable";
  return "errorGeneric";
}

/** Page-level access derived from the list load error. */
export function employeePageAccess(err: unknown): "owner_only" | "owner_unassigned" | "unavailable" | "error" {
  const key = employeeErrorKey(err);
  if (key === "errorOwnerOnly") return "owner_only";
  if (key === "errorOwnerUnassigned") return "owner_unassigned";
  if (key === "errorUnavailable") return "unavailable";
  return "error";
}

/** Devices that can receive NEW assignments (same rule as the Cloud API). */
export function isAssignableDevice(device: PortalDeviceManagementDevice): boolean {
  return device.lifecycleStatus === "active" && Boolean(device.licenseId);
}

export type EmployeeDeviceChip = {
  deviceId: string;
  name: string;
  /** false when the device is no longer usable (blocked, released …). */
  usable: boolean;
};

export type EmployeeRowView = {
  id: string;
  displayName: string;
  role: EmployeeRole;
  active: boolean;
  hasPin: boolean;
  devices: EmployeeDeviceChip[] | null;
};

export function buildEmployeeRows(input: {
  employees: PortalEmployee[];
  assignments: Record<string, EmployeeDeviceAssignment[] | undefined>;
  devices: PortalDeviceManagementDevice[];
  unnamedDevice: string;
}): EmployeeRowView[] {
  const deviceById = new Map(input.devices.map((d) => [d.id, d]));
  return [...input.employees]
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "active" ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    })
    .map((e) => {
      const rows = input.assignments[e.id];
      return {
        id: e.id,
        displayName: e.displayName,
        role: e.role,
        active: e.status === "active",
        hasPin: Boolean(e.credential?.hasPin && !e.credential?.revokedAt),
        devices: rows
          ? rows.map((a) => {
              const d = deviceById.get(a.deviceId);
              return {
                deviceId: a.deviceId,
                // EMP.DEVICE.2: Cloud name together with the station identifier.
                name: deviceDisplayLabel(d?.name, d?.stationCode, input.unnamedDevice),
                usable: d ? d.lifecycleStatus === "active" : false,
              };
            })
          : null,
      };
    });
}

/** Adds/removes needed to move from the current to the desired device set. */
export function diffDeviceSelection(current: string[], desired: string[]) {
  const cur = new Set(current);
  const want = new Set(desired);
  return {
    assign: [...want].filter((id) => !cur.has(id)),
    unassign: [...cur].filter((id) => !want.has(id)),
  };
}
