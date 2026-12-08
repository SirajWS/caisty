/**
 * PORTAL.AUDIT.1 — read-only Security Activity for merchant owners.
 *
 * Source: employee_auth_events (AUDIT.LOGIN.1, migration 048). No new table.
 * - Organization isolation: every query is bound to the authenticated owner's
 *   orgId; employee and station joins also require the same orgId, so a
 *   foreign id can never resolve to another organization's name.
 * - Output allowlist: no session ids, request ids, dedupe keys, metadata,
 *   PINs, tokens or license keys ever leave the server.
 */
import { and, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";

import { db } from "../../db/client.js";
import { devices } from "../../db/schema/devices.js";
import { employeeAuthEvents, employees } from "../../db/schema/employees.js";
import {
  EMPLOYEE_AUTH_EVENT_TYPES,
  type EmployeeAuthEventType,
} from "../employees/employeeAuthEvents.js";

export const SECURITY_ACTIVITY_MAX_LIMIT = 100;
export const SECURITY_ACTIVITY_DEFAULT_LIMIT = 25;

export type SecurityActivityResult = "success" | "failed" | "blocked" | "ended";

export const SECURITY_EVENT_RESULT: Record<EmployeeAuthEventType, SecurityActivityResult> = {
  LOGIN_SUCCESS: "success",
  UNLOCK_SUCCESS: "success",
  LOGOUT: "success",
  LOGIN_FAILED: "failed",
  UNLOCK_FAILED: "failed",
  LOGIN_THROTTLED: "blocked",
  SESSION_REVOKED: "ended",
  SESSION_EXPIRED: "ended",
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^[a-z0-9_]{1,64}$/;

export type SecurityActivityFilters = {
  from: Date | null;
  to: Date | null;
  employeeId: string | null;
  deviceId: string | null;
  eventType: EmployeeAuthEventType | null;
  limit: number;
  offset: number;
};

export type FilterParseResult =
  | { ok: true; filters: SecurityActivityFilters }
  | { ok: false; code: "INVALID_FILTER"; field: string };

function parseDate(value: unknown): Date | null | "invalid" {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 40) return "invalid";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "invalid" : d;
}

/** Validates query parameters; never trusts a client-supplied organization. */
export function parseSecurityActivityQuery(q: Record<string, unknown>): FilterParseResult {
  if (q.orgId != null || q.org_id != null) return { ok: false, code: "INVALID_FILTER", field: "orgId" };
  const from = parseDate(q.from);
  if (from === "invalid") return { ok: false, code: "INVALID_FILTER", field: "from" };
  const to = parseDate(q.to);
  if (to === "invalid") return { ok: false, code: "INVALID_FILTER", field: "to" };
  if (from && to && from > to) return { ok: false, code: "INVALID_FILTER", field: "to" };

  const uuidOrNull = (v: unknown): string | null | "invalid" => {
    if (v == null || v === "") return null;
    return typeof v === "string" && UUID_RE.test(v) ? v.toLowerCase() : "invalid";
  };
  const employeeId = uuidOrNull(q.employeeId);
  if (employeeId === "invalid") return { ok: false, code: "INVALID_FILTER", field: "employeeId" };
  const deviceId = uuidOrNull(q.deviceId);
  if (deviceId === "invalid") return { ok: false, code: "INVALID_FILTER", field: "deviceId" };

  let eventType: EmployeeAuthEventType | null = null;
  if (q.eventType != null && q.eventType !== "") {
    if (!(EMPLOYEE_AUTH_EVENT_TYPES as readonly unknown[]).includes(q.eventType)) {
      return { ok: false, code: "INVALID_FILTER", field: "eventType" };
    }
    eventType = q.eventType as EmployeeAuthEventType;
  }

  const rawLimit = Number(q.limit);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.trunc(rawLimit), SECURITY_ACTIVITY_MAX_LIMIT)
      : SECURITY_ACTIVITY_DEFAULT_LIMIT;
  const rawPage = Number(q.page);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(Math.trunc(rawPage), 100_000) : 1;

  return {
    ok: true,
    filters: { from, to, employeeId, deviceId, eventType, limit, offset: (page - 1) * limit },
  };
}

export type SecurityActivityRow = {
  id: string;
  eventType: string;
  createdAt: Date;
  reasonCode: string | null;
  revocationReason: string | null;
  employeeId: string | null;
  employeeName: string | null;
  employeeRole: string | null;
  deviceId: string | null;
  stationName: string | null;
  stationCode: string | null;
};

export type SecurityActivityItem = {
  id: string;
  eventType: EmployeeAuthEventType;
  result: SecurityActivityResult;
  occurredAt: string;
  reasonCode: string | null;
  employee: { id: string; displayName: string | null; role: string | null } | null;
  station: { id: string; name: string | null; stationCode: string | null } | null;
};

const safeCode = (v: string | null) => (v && CODE_RE.test(v) ? v : null);

/** Allowlisted DTO: only these fields are ever returned. */
export function toSecurityActivityItem(row: SecurityActivityRow): SecurityActivityItem | null {
  if (!(EMPLOYEE_AUTH_EVENT_TYPES as readonly string[]).includes(row.eventType)) return null;
  const eventType = row.eventType as EmployeeAuthEventType;
  return {
    id: row.id,
    eventType,
    result: SECURITY_EVENT_RESULT[eventType],
    occurredAt: row.createdAt.toISOString(),
    reasonCode: safeCode(row.revocationReason) ?? safeCode(row.reasonCode),
    employee: row.employeeId
      ? { id: row.employeeId, displayName: row.employeeName, role: row.employeeRole }
      : null,
    station: row.deviceId
      ? { id: row.deviceId, name: row.stationName, stationCode: row.stationCode }
      : null,
  };
}

export function securityActivityWhere(orgId: string, f: SecurityActivityFilters): SQL {
  const parts: SQL[] = [eq(employeeAuthEvents.orgId, orgId)];
  if (f.from) parts.push(gte(employeeAuthEvents.createdAt, f.from));
  if (f.to) parts.push(lte(employeeAuthEvents.createdAt, f.to));
  if (f.employeeId) parts.push(eq(employeeAuthEvents.employeeId, f.employeeId));
  if (f.deviceId) parts.push(eq(employeeAuthEvents.deviceId, f.deviceId));
  if (f.eventType) parts.push(eq(employeeAuthEvents.eventType, f.eventType));
  return and(...parts)!;
}

type Db = Pick<typeof db, "select">;

export function securityActivityListQuery(database: Db, orgId: string, f: SecurityActivityFilters) {
  return database
    .select({
      id: employeeAuthEvents.id,
      eventType: employeeAuthEvents.eventType,
      createdAt: employeeAuthEvents.createdAt,
      reasonCode: employeeAuthEvents.reasonCode,
      revocationReason: employeeAuthEvents.revocationReason,
      employeeId: employeeAuthEvents.employeeId,
      employeeName: employees.displayName,
      employeeRole: employees.role,
      deviceId: employeeAuthEvents.deviceId,
      stationName: devices.name,
      stationCode: devices.stationCode,
    })
    .from(employeeAuthEvents)
    .leftJoin(
      employees,
      and(eq(employees.id, employeeAuthEvents.employeeId), eq(employees.orgId, employeeAuthEvents.orgId)),
    )
    .leftJoin(
      devices,
      and(eq(devices.id, employeeAuthEvents.deviceId), eq(devices.orgId, employeeAuthEvents.orgId)),
    )
    .where(securityActivityWhere(orgId, f))
    .orderBy(desc(employeeAuthEvents.createdAt), desc(employeeAuthEvents.id))
    .limit(f.limit)
    .offset(f.offset);
}

export type SecurityActivityPage = {
  items: SecurityActivityItem[];
  pagination: { total: number; limit: number; offset: number; page: number; totalPages: number };
};

export type SecurityActivityStore = {
  list(orgId: string, f: SecurityActivityFilters): Promise<SecurityActivityRow[]>;
  count(orgId: string, f: SecurityActivityFilters): Promise<number>;
  filterOptions(orgId: string): Promise<SecurityActivityFilterOptions>;
};

export type SecurityActivityFilterOptions = {
  employees: Array<{ id: string; displayName: string; role: string }>;
  stations: Array<{ id: string; name: string; stationCode: string | null }>;
  eventTypes: readonly EmployeeAuthEventType[];
};

export const dbSecurityActivityStore: SecurityActivityStore = {
  async list(orgId, f) {
    return (await securityActivityListQuery(db, orgId, f)) as SecurityActivityRow[];
  },
  async count(orgId, f) {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(employeeAuthEvents)
      .where(securityActivityWhere(orgId, f));
    return Number(row?.n ?? 0);
  },
  async filterOptions(orgId) {
    const [emps, stations] = await Promise.all([
      db
        .select({ id: employees.id, displayName: employees.displayName, role: employees.role })
        .from(employees)
        .where(eq(employees.orgId, orgId))
        .orderBy(employees.displayName),
      db
        .select({ id: devices.id, name: devices.name, stationCode: devices.stationCode })
        .from(devices)
        .where(eq(devices.orgId, orgId))
        .orderBy(devices.name),
    ]);
    return { employees: emps, stations, eventTypes: EMPLOYEE_AUTH_EVENT_TYPES };
  },
};

export async function loadSecurityActivityPage(
  store: SecurityActivityStore,
  orgId: string,
  f: SecurityActivityFilters,
): Promise<SecurityActivityPage> {
  const [rows, total] = await Promise.all([store.list(orgId, f), store.count(orgId, f)]);
  const items = rows.map(toSecurityActivityItem).filter((x): x is SecurityActivityItem => x !== null);
  return {
    items,
    pagination: {
      total,
      limit: f.limit,
      offset: f.offset,
      page: Math.floor(f.offset / f.limit) + 1,
      totalPages: Math.max(1, Math.ceil(total / f.limit)),
    },
  };
}
