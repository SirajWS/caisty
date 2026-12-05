/**
 * AUDIT.LOGIN.1 — Employee authentication audit events (append-only table
 * employee_auth_events, migration 048).
 *
 * Rules:
 * - Only server-verified facts are written: organization and device from device
 *   authentication, employee only when verified to belong to that organization,
 *   session from a signature-verified token matched against its stored hash.
 * - Never written: PINs, PIN hashes, session tokens, authorization headers, raw
 *   request bodies. Metadata is an allowlist of short, non-sensitive values.
 * - Failure handling: auditing is best-effort and never changes an
 *   authentication outcome. A failed write is logged (without event content) and
 *   counted; login throttling and session rules are enforced independently.
 * - Growth: dedupe keys collapse repeated events (same expired/revoked session,
 *   logout, throttling window); failed logins are bounded by the throttling.
 */

import { db } from "../../db/client.js";
import { employeeAuthEvents } from "../../db/schema/employees.js";
import { EMPLOYEE_AUTH_LOCKOUT_MS } from "./employeeAuthRateLimit.js";
import type { EmployeeLoginAuthEvent } from "./employeeLogin.js";

export const EMPLOYEE_AUTH_EVENT_TYPES = [
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
  "LOGIN_THROTTLED",
  "UNLOCK_SUCCESS",
  "UNLOCK_FAILED",
  "LOGOUT",
  "SESSION_REVOKED",
  "SESSION_EXPIRED",
] as const;

export type EmployeeAuthEventType = (typeof EMPLOYEE_AUTH_EVENT_TYPES)[number];

/** Metadata keys that may be stored (everything else is dropped). */
const METADATA_ALLOWLIST = new Set(["flow", "scope", "replacedSessionId", "rejectedBy"]);
const CODE_RE = /^[a-z0-9_]{1,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export type EmployeeAuthEventInput = {
  orgId: string;
  eventType: EmployeeAuthEventType;
  employeeId?: string | null;
  deviceId?: string | null;
  sessionId?: string | null;
  reasonCode?: string | null;
  revocationReason?: string | null;
  requestId?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown>;
};

export type EmployeeAuthEventRow = {
  orgId: string;
  eventType: EmployeeAuthEventType;
  employeeId: string | null;
  deviceId: string | null;
  sessionId: string | null;
  reasonCode: string | null;
  revocationReason: string | null;
  requestId: string | null;
  dedupeKey: string | null;
  metadata: Record<string, unknown>;
};

function uuidOrNull(value: unknown): string | null {
  const s = typeof value === "string" ? value.trim() : "";
  return UUID_RE.test(s) ? s.toLowerCase() : null;
}

/** Lower-case snake_case code, or null (never free text). */
export function normalizeAuthCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return CODE_RE.test(s) ? s : null;
}

function sanitizeMetadata(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!metadata) return out;
  for (const [key, value] of Object.entries(metadata)) {
    if (!METADATA_ALLOWLIST.has(key)) continue;
    if (key === "replacedSessionId") {
      const id = uuidOrNull(value);
      if (id) out[key] = id;
      continue;
    }
    const code = normalizeAuthCode(value);
    if (code) out[key] = code;
  }
  return out;
}

/** Pure: validates and reduces an input to the row that may be stored. */
export function buildEmployeeAuthEventRow(input: EmployeeAuthEventInput): EmployeeAuthEventRow | null {
  const orgId = uuidOrNull(input.orgId);
  if (!orgId) return null;
  if (!(EMPLOYEE_AUTH_EVENT_TYPES as readonly string[]).includes(input.eventType)) return null;
  const requestId =
    typeof input.requestId === "string" && REQUEST_ID_RE.test(input.requestId)
      ? input.requestId
      : null;
  const dedupeKey =
    typeof input.dedupeKey === "string" && input.dedupeKey.length > 0
      ? input.dedupeKey.slice(0, 200)
      : null;
  return {
    orgId,
    eventType: input.eventType,
    employeeId: uuidOrNull(input.employeeId),
    deviceId: uuidOrNull(input.deviceId),
    sessionId: uuidOrNull(input.sessionId),
    reasonCode: normalizeAuthCode(input.reasonCode),
    revocationReason: normalizeAuthCode(input.revocationReason),
    requestId,
    dedupeKey,
    metadata: sanitizeMetadata(input.metadata),
  };
}

/** One SESSION_REVOKED / SESSION_EXPIRED / LOGOUT event per session. */
export function sessionDedupeKey(eventType: EmployeeAuthEventType, sessionId: string): string {
  return `${eventType}:${sessionId}`;
}

/** At most one LOGIN_THROTTLED per org/device/employee/scope and lockout window. */
export function throttleDedupeKey(input: {
  orgId: string;
  deviceId: string;
  employeeId: string | null;
  scope: string | null | undefined;
  now?: number;
}): string {
  const bucket = Math.floor((input.now ?? Date.now()) / EMPLOYEE_AUTH_LOCKOUT_MS);
  return [
    "LOGIN_THROTTLED",
    input.orgId,
    input.deviceId,
    input.employeeId ?? "unknown",
    normalizeAuthCode(input.scope) ?? "any",
    bucket,
  ].join(":");
}

/**
 * Maps a login-core outcome to an audit event. UNLOCK_* is used only when the
 * login core ran in "unlock" mode, which only the unlock route sets after it
 * verified the caller's current session — never from a client flag.
 */
export function loginAuthEventToInput(
  event: EmployeeLoginAuthEvent,
  requestId?: string | null,
  now: number = Date.now(),
): EmployeeAuthEventInput {
  if (event.kind === "session_revoked") {
    const sessionId = event.sessionId ?? "";
    return {
      orgId: event.orgId,
      eventType: "SESSION_REVOKED",
      employeeId: event.employeeId,
      deviceId: event.deviceId,
      sessionId: event.sessionId ?? null,
      reasonCode: event.reason,
      revocationReason: event.revocationReason ?? null,
      requestId: requestId ?? null,
      // Same key as a later rejected use of that session → recorded once.
      dedupeKey: sessionDedupeKey("SESSION_REVOKED", sessionId),
      metadata: { flow: event.mode },
    };
  }
  const unlock = event.mode === "unlock";
  const eventType: EmployeeAuthEventType =
    event.kind === "success"
      ? unlock ? "UNLOCK_SUCCESS" : "LOGIN_SUCCESS"
      : event.kind === "failed"
        ? unlock ? "UNLOCK_FAILED" : "LOGIN_FAILED"
        : "LOGIN_THROTTLED";
  let dedupeKey: string | null = null;
  if (event.kind === "throttled") {
    dedupeKey = throttleDedupeKey({
      orgId: event.orgId,
      deviceId: event.deviceId,
      employeeId: event.employeeId,
      scope: event.scope,
      now,
    });
  } else if (event.collapse) {
    // Requests rejected before throttling applies: one per device and window.
    dedupeKey = [
      eventType,
      normalizeAuthCode(event.reason) ?? "unknown",
      event.orgId,
      event.deviceId,
      Math.floor(now / EMPLOYEE_AUTH_LOCKOUT_MS),
    ].join(":");
  }
  return {
    orgId: event.orgId,
    eventType,
    employeeId: event.employeeId,
    deviceId: event.deviceId,
    sessionId: event.sessionId ?? null,
    reasonCode: event.reason,
    requestId: requestId ?? null,
    dedupeKey,
    metadata: { flow: event.mode, ...(event.scope ? { scope: event.scope } : {}) },
  };
}

let failedWrites = 0;

/** Monitoring: number of audit writes that failed in this process. */
export function getEmployeeAuthAuditFailureCount(): number {
  return failedWrites;
}

export type EmployeeAuthEventWriter = (row: EmployeeAuthEventRow) => Promise<void>;

const dbWriter: EmployeeAuthEventWriter = async (row) => {
  const insert = db.insert(employeeAuthEvents).values(row);
  if (row.dedupeKey) {
    await insert.onConflictDoNothing();
  } else {
    await insert;
  }
};

let writer: EmployeeAuthEventWriter = dbWriter;

/** Tests only: replace the database writer. Returns a restore function. */
export function __setEmployeeAuthEventWriterForTests(next: EmployeeAuthEventWriter): () => void {
  const previous = writer;
  writer = next;
  return () => {
    writer = previous;
  };
}

/**
 * Best-effort write. Never throws and never changes the caller's outcome.
 * @returns true when the row was accepted (or deduplicated), false otherwise.
 */
export async function recordEmployeeAuthEvent(input: EmployeeAuthEventInput): Promise<boolean> {
  const row = buildEmployeeAuthEventRow(input);
  if (!row) {
    failedWrites += 1;
    return false;
  }
  try {
    await writer(row);
    return true;
  } catch (err) {
    failedWrites += 1;
    const code =
      err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "unknown";
    // Event content is deliberately not logged.
    console.warn(`[employee-auth-audit] write failed (${row.eventType}, db code ${code})`);
    return false;
  }
}
