/**
 * EMP.PORTAL.1b — Business Portal client for the Cloud employee APIs.
 *
 * Reuses the existing owner-only endpoints (EMP.1b.3 / EMP.OWNER.1 / EMP.DEVICE.1).
 * The portal never sends an orgId: the organization comes from the verified
 * owner session on the server. PINs are only ever sent (create / reset), never
 * read back; the API returns no PIN or PIN hash.
 */

import { clearPortalToken, getStoredPortalToken } from "../portalApi";

const RAW_API_BASE =
  import.meta.env.VITE_CLOUD_API_URL ||
  (import.meta.env.DEV ? "http://localhost:3333" : "https://api.caisty.com");
const API_BASE = RAW_API_BASE.replace(/\/+$/, "");

export const EMPLOYEE_ROLES = ["CASHIER", "MANAGER", "ADMIN"] as const;
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];

export type PortalEmployee = {
  id: string;
  displayName: string;
  role: EmployeeRole;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
  deactivatedAt: string | null;
  credential?: { hasPin: boolean; rotatedAt: string | null; revokedAt: string | null } | null;
};

export type EmployeeDeviceAssignment = {
  id: string;
  employeeId: string;
  deviceId: string;
  assignedAt: string;
};

export class PortalEmployeeApiError extends Error {
  readonly code: string;
  readonly httpStatus: number;
  constructor(input: { message: string; code?: string; httpStatus: number }) {
    super(input.message);
    this.name = "PortalEmployeeApiError";
    this.httpStatus = input.httpStatus;
    this.code = input.code || (input.httpStatus === 0 ? "NETWORK" : "UNKNOWN");
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export async function employeeFetch<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new PortalEmployeeApiError({ message: "Not signed in.", code: "UNAUTHORIZED", httpStatus: 401 });
  }
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new PortalEmployeeApiError({ message: "Connection problem.", code: "NETWORK", httpStatus: 0 });
  }

  if (res.status === 401) {
    clearPortalToken();
    throw new PortalEmployeeApiError({ message: "Session expired.", code: "UNAUTHORIZED", httpStatus: 401 });
  }

  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    if (!res.ok) {
      throw new PortalEmployeeApiError({ message: "Unexpected server response.", httpStatus: res.status });
    }
  }
  if (!res.ok) {
    const message = typeof json.message === "string" ? json.message : "Request failed.";
    // Missing route (old API) is reported as "service unavailable", not a bug text.
    const routeMissing = res.status === 404 && /^Route (GET|POST|PUT|PATCH|DELETE):/i.test(message);
    throw new PortalEmployeeApiError({
      message,
      code: routeMissing ? "SERVICE_UNAVAILABLE" : typeof json.code === "string" ? json.code : undefined,
      httpStatus: res.status,
    });
  }
  return json as T;
}

const enc = encodeURIComponent;
const PAGE_SIZE = 50;
const MAX_PAGES = 20;

/** All employees of the owner's organization (paged server-side, max 50/page). */
export async function listPortalEmployees(): Promise<PortalEmployee[]> {
  const out: PortalEmployee[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await employeeFetch<{ employees?: PortalEmployee[]; total?: number }>(
      "GET",
      `/portal/employees?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
    );
    const rows = Array.isArray(body.employees) ? body.employees : [];
    out.push(...rows);
    const total = typeof body.total === "number" ? body.total : out.length;
    if (rows.length < PAGE_SIZE || out.length >= total) break;
  }
  return out;
}

export async function createPortalEmployee(input: {
  displayName: string;
  role: EmployeeRole;
  pin: string;
}): Promise<PortalEmployee> {
  const body = await employeeFetch<{ employee: PortalEmployee }>("POST", "/portal/employees", {
    displayName: input.displayName,
    role: input.role,
    pin: input.pin,
  });
  return body.employee;
}

export async function updatePortalEmployee(
  employeeId: string,
  input: { displayName?: string; role?: EmployeeRole },
): Promise<PortalEmployee> {
  const body = await employeeFetch<{ employee: PortalEmployee }>(
    "PATCH",
    `/portal/employees/${enc(employeeId)}`,
    input,
  );
  return body.employee;
}

export async function setPortalEmployeeActive(employeeId: string, active: boolean): Promise<PortalEmployee> {
  const body = await employeeFetch<{ employee: PortalEmployee }>(
    "POST",
    `/portal/employees/${enc(employeeId)}/${active ? "reactivate" : "deactivate"}`,
  );
  return body.employee;
}

export async function resetPortalEmployeePin(employeeId: string, pin: string): Promise<void> {
  await employeeFetch("POST", `/portal/employees/${enc(employeeId)}/reset-pin`, { pin });
}

/** EMP.PORTAL.2 — one permission as described by the Cloud registry. */
export type PortalEmployeePermission = {
  permission: string;
  roleDefault: boolean;
  override: "allow" | "deny" | null;
  effective: boolean;
  overridable: boolean;
};

export type PortalPermissionOverride = { permission: string; effect: "allow" | "deny" };

function permissionList(body: { permissions?: unknown }): PortalEmployeePermission[] {
  return Array.isArray(body.permissions) ? (body.permissions as PortalEmployeePermission[]) : [];
}

export async function getPortalEmployeePermissions(employeeId: string): Promise<PortalEmployeePermission[]> {
  const body = await employeeFetch<{ permissions?: unknown }>("GET", `/portal/employees/${enc(employeeId)}`);
  return permissionList(body);
}

/** Replaces the employee's overrides; an empty list resets to role defaults. */
export async function setPortalEmployeePermissions(
  employeeId: string,
  overrides: PortalPermissionOverride[],
): Promise<PortalEmployeePermission[]> {
  const body = await employeeFetch<{ permissions?: unknown }>(
    "PUT",
    `/portal/employees/${enc(employeeId)}/permissions`,
    { overrides },
  );
  return permissionList(body);
}

export async function listEmployeeDevices(employeeId: string): Promise<EmployeeDeviceAssignment[]> {
  const body = await employeeFetch<{ assignments?: EmployeeDeviceAssignment[] }>(
    "GET",
    `/portal/employees/${enc(employeeId)}/devices`,
  );
  return Array.isArray(body.assignments) ? body.assignments : [];
}

export async function assignEmployeeDevice(employeeId: string, deviceId: string): Promise<void> {
  await employeeFetch("PUT", `/portal/devices/${enc(deviceId)}/employees/${enc(employeeId)}`);
}

export async function unassignEmployeeDevice(
  employeeId: string,
  deviceId: string,
): Promise<{ sessionsRevoked: number }> {
  const body = await employeeFetch<{ sessionsRevoked?: number }>(
    "DELETE",
    `/portal/devices/${enc(deviceId)}/employees/${enc(employeeId)}`,
  );
  return { sessionsRevoked: Number(body.sessionsRevoked ?? 0) };
}
