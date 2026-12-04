/**
 * EMP.PORTAL.1a — Read-only view of EMP.DEVICE.1 employee ↔ device assignments.
 *
 * Uses the Cloud owner-only endpoints:
 *   GET /portal/devices/:deviceId/employees  (assignments for one device)
 *   GET /portal/employees                    (names / roles / status)
 * Organization isolation and owner authorization are enforced by the Cloud API;
 * the portal never sends an orgId. Assignment changes are out of scope here.
 */

import { PortalDeviceApiError, portalDeviceFetch } from "./portalDeviceApi";

export type DeviceAssignmentRecord = {
  id: string;
  employeeId: string;
  deviceId: string;
  assignedAt: string;
};

export type PortalEmployeeSummary = {
  id: string;
  displayName: string;
  role: string;
  status: string;
};

export type AssignedEmployeeView = {
  employeeId: string;
  displayName: string | null;
  role: string | null;
  active: boolean;
  assignedAt: string;
};

/** Overall availability of the assignment view for this portal user. */
export type AssignmentAccess = "ok" | "owner_only" | "unavailable" | "error";

export type DeviceAssignmentState =
  | { status: "loading" }
  | { status: "ready"; employees: AssignedEmployeeView[] }
  | { status: "error" };

const EMPLOYEE_PAGE_SIZE = 50;
const EMPLOYEE_MAX_PAGES = 10;

export async function fetchDeviceAssignments(deviceId: string): Promise<DeviceAssignmentRecord[]> {
  const body = await portalDeviceFetch<{ assignments?: unknown }>(
    "GET",
    `/portal/devices/${encodeURIComponent(deviceId)}/employees`,
  );
  return Array.isArray(body.assignments)
    ? (body.assignments as DeviceAssignmentRecord[]).filter(
        (a) => a && typeof a.employeeId === "string" && typeof a.deviceId === "string",
      )
    : [];
}

export async function fetchPortalEmployeeSummaries(): Promise<PortalEmployeeSummary[]> {
  const all: PortalEmployeeSummary[] = [];
  for (let page = 0; page < EMPLOYEE_MAX_PAGES; page += 1) {
    const body = await portalDeviceFetch<{ employees?: unknown; total?: unknown }>(
      "GET",
      `/portal/employees?limit=${EMPLOYEE_PAGE_SIZE}&offset=${page * EMPLOYEE_PAGE_SIZE}`,
    );
    const rows = Array.isArray(body.employees) ? (body.employees as PortalEmployeeSummary[]) : [];
    all.push(...rows);
    const total = typeof body.total === "number" ? body.total : all.length;
    if (rows.length < EMPLOYEE_PAGE_SIZE || all.length >= total) break;
  }
  return all;
}

/** Maps a Cloud error to what the portal can show (no internal details). */
export function classifyAssignmentError(err: unknown): AssignmentAccess {
  if (!(err instanceof PortalDeviceApiError)) return "error";
  if (err.httpStatus === 403) return "owner_only";
  if (err.code === "SERVICE_UNAVAILABLE" || err.httpStatus === 503 || err.httpStatus >= 500) {
    return "unavailable";
  }
  return "error";
}

/** Pure join of assignments with the employee directory, sorted by name. */
export function buildAssignedEmployees(
  assignments: DeviceAssignmentRecord[],
  employees: PortalEmployeeSummary[],
): AssignedEmployeeView[] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const seen = new Set<string>();
  const out: AssignedEmployeeView[] = [];
  for (const a of assignments) {
    if (seen.has(a.employeeId)) continue;
    seen.add(a.employeeId);
    const e = byId.get(a.employeeId);
    out.push({
      employeeId: a.employeeId,
      displayName: e?.displayName?.trim() || null,
      role: e?.role ?? null,
      active: e ? String(e.status).toLowerCase() === "active" : false,
      assignedAt: a.assignedAt,
    });
  }
  return out.sort((x, y) => {
    if (x.displayName && y.displayName) return x.displayName.localeCompare(y.displayName);
    if (x.displayName) return -1;
    if (y.displayName) return 1;
    return x.employeeId.localeCompare(y.employeeId);
  });
}

/** Devices whose assignments are worth showing (released/rejected are history). */
export function assignmentDeviceIds(
  devices: { id: string; isHistorical: boolean }[],
): string[] {
  return devices.filter((d) => !d.isHistorical).map((d) => d.id);
}

/** Short, non-secret identifier for display (full id stays in the tooltip). */
export function shortIdentifier(id: string | null | undefined): string {
  const s = String(id ?? "").trim();
  if (!s) return "";
  return s.length > 8 ? s.slice(0, 8) : s;
}
