/**
 * PORTAL.AUDIT.1 — client for the read-only Security Activity API.
 * Reuses the employee API transport (owner token, error codes).
 */
import { employeeFetch } from "../employees/portalEmployeeApi";
import type { PortalPaginationMeta } from "../portal/portalPagination";

export const SECURITY_EVENT_TYPES = [
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
  "LOGIN_THROTTLED",
  "UNLOCK_SUCCESS",
  "UNLOCK_FAILED",
  "LOGOUT",
  "SESSION_REVOKED",
  "SESSION_EXPIRED",
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];
export type SecurityEventResult = "success" | "failed" | "blocked" | "ended";

export type SecurityActivityItem = {
  id: string;
  eventType: SecurityEventType;
  result: SecurityEventResult;
  occurredAt: string;
  reasonCode: string | null;
  employee: { id: string; displayName: string | null; role: string | null } | null;
  station: { id: string; name: string | null; stationCode: string | null } | null;
};

export type SecurityActivityFilterOptions = {
  employees: Array<{ id: string; displayName: string; role: string }>;
  stations: Array<{ id: string; name: string; stationCode: string | null }>;
};

export type SecurityActivityQuery = {
  fromDate: string; // YYYY-MM-DD (local day) or ""
  toDate: string;
  employeeId: string;
  deviceId: string;
  eventType: string;
  page: number;
};

export const SECURITY_ACTIVITY_PAGE_SIZE = 25;

/** Local calendar days → ISO instants (start of `from`, end of `to`). */
export function buildSecurityActivityParams(q: SecurityActivityQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (q.fromDate) p.set("from", new Date(`${q.fromDate}T00:00:00`).toISOString());
  if (q.toDate) p.set("to", new Date(`${q.toDate}T23:59:59.999`).toISOString());
  if (q.employeeId) p.set("employeeId", q.employeeId);
  if (q.deviceId) p.set("deviceId", q.deviceId);
  if (q.eventType) p.set("eventType", q.eventType);
  p.set("page", String(Math.max(1, q.page)));
  p.set("limit", String(SECURITY_ACTIVITY_PAGE_SIZE));
  return p;
}

export async function getSecurityActivity(
  q: SecurityActivityQuery,
): Promise<{ items: SecurityActivityItem[]; pagination: PortalPaginationMeta }> {
  return employeeFetch("GET", `/portal/security-activity?${buildSecurityActivityParams(q).toString()}`);
}

export async function getSecurityActivityFilters(): Promise<SecurityActivityFilterOptions> {
  return employeeFetch("GET", "/portal/security-activity/filters");
}
