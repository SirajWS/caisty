/** PORTAL.AUDIT.1 — pure view helpers for the Security Activity page. */
import { employeeErrorKey } from "../employees/employeePortalState";
import { PortalEmployeeApiError } from "../employees/portalEmployeeApi";
import type { PortalTranslations } from "../translations/portal";
import type {
  SecurityActivityItem,
  SecurityActivityQuery,
  SecurityEventResult,
  SecurityEventType,
} from "./portalSecurityActivityApi";

type T = PortalTranslations["securityActivity"];

export const EMPTY_SECURITY_QUERY: SecurityActivityQuery = {
  fromDate: "",
  toDate: "",
  employeeId: "",
  deviceId: "",
  eventType: "",
  page: 1,
};

export type SecurityErrorKey =
  | "errorOwnerOnly"
  | "errorOwnerUnassigned"
  | "errorUnavailable"
  | "errorSessionExpired"
  | "errorNetwork"
  | "errorFilter"
  | "loadError";

export function securityActivityErrorKey(err: unknown): SecurityErrorKey {
  if (err instanceof PortalEmployeeApiError && err.code === "INVALID_FILTER") return "errorFilter";
  const key = employeeErrorKey(err);
  switch (key) {
    case "errorOwnerOnly":
    case "errorOwnerUnassigned":
    case "errorUnavailable":
    case "errorSessionExpired":
    case "errorNetwork":
      return key;
    default:
      return "loadError";
  }
}

/** The end date must not be before the start date (checked before sending). */
export function isSecurityDateRangeValid(q: Pick<SecurityActivityQuery, "fromDate" | "toDate">): boolean {
  return !q.fromDate || !q.toDate || q.fromDate <= q.toDate;
}

export function eventLabel(t: T, type: SecurityEventType): string {
  return t[`ev${type}` as keyof T] ?? type;
}

export function resultLabel(t: T, result: SecurityEventResult): string {
  return {
    success: t.resSuccess,
    failed: t.resFailed,
    blocked: t.resBlocked,
    ended: t.resEnded,
  }[result];
}

/** Maps a result to an existing badge tone (green / red / amber / neutral). */
export function resultBadgeStatus(result: SecurityEventResult): string {
  return { success: "active", failed: "revoked", blocked: "expired", ended: "inactive" }[result];
}

export function roleText(t: T, role: string | null | undefined): string | null {
  if (!role) return null;
  const key = `role${role}` as keyof T;
  return t[key] ?? null;
}

export function employeeText(t: T, item: SecurityActivityItem): string {
  if (!item.employee) return t.noEmployee;
  return item.employee.displayName || t.unknownEmployee;
}

export function stationText(t: T, item: SecurityActivityItem): string {
  if (!item.station) return t.noStation;
  const name = item.station.name || t.unknownStation;
  return item.station.stationCode ? `${name} · ${item.station.stationCode}` : name;
}

export function formatSecurityTime(iso: string, localeTag: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(localeTag, { dateStyle: "medium", timeStyle: "medium" }).format(d);
}
