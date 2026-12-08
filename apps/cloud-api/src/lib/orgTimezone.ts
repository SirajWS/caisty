// CURRENCY.INTL.1 — authoritative organization timezone for business dates and
// reporting boundaries. Stored in business_profiles.timezone (migration 051).
// NULL / not configured keeps the legacy Europe/Berlin reporting calendar, so
// existing organizations keep their historical reporting semantics.
//
// The column is read through to_jsonb(row) so this module works both before
// and after migration 051 is applied (it is not part of the Drizzle table
// definition until then).

import { sql } from "drizzle-orm";

import { db } from "../db/client.js";

/** Reporting calendar of every organization that has not chosen a timezone. */
export const LEGACY_REPORTING_TIMEZONE = "Europe/Berlin";

const IANA_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/;

let supportedZones: Set<string> | null = null;

function runtimeZones(): Set<string> | null {
  if (supportedZones) return supportedZones;
  const fn = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] })
    .supportedValuesOf;
  if (typeof fn !== "function") return null;
  supportedZones = new Set([...fn("timeZone"), "UTC"]);
  return supportedZones;
}

/**
 * Canonical IANA name, or null when the value is not a valid IANA timezone.
 * Offsets ("+01:00"), abbreviations ("CET" is accepted only if the runtime lists it)
 * and unknown names are rejected.
 */
export function normalizeIanaTimeZone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64 || !IANA_SHAPE.test(trimmed)) return null;
  let canonical: string;
  try {
    canonical = new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).resolvedOptions()
      .timeZone;
  } catch {
    return null;
  }
  const zones = runtimeZones();
  if (zones && !zones.has(trimmed) && !zones.has(canonical)) return null;
  return trimmed;
}

export function isValidIanaTimeZone(value: unknown): boolean {
  return normalizeIanaTimeZone(value) !== null;
}

/** Stored organization timezone, or the legacy calendar when unset or invalid. */
export function resolveReportingTimeZone(stored: string | null | undefined): string {
  return normalizeIanaTimeZone(stored) ?? LEGACY_REPORTING_TIMEZONE;
}

/** Raw stored value; null when unset or when migration 051 is not applied yet. */
export async function loadOrgTimeZoneSetting(orgId: string): Promise<string | null> {
  // postgres-js returns the row array directly.
  const rows = (await db.execute(
    sql`SELECT to_jsonb(bp) ->> 'timezone' AS timezone
        FROM business_profiles bp
        WHERE bp.org_id = ${orgId}
        LIMIT 1`,
  )) as unknown as Array<{ timezone: string | null }>;
  const value = rows[0]?.timezone ?? null;
  return value && typeof value === "string" ? value : null;
}

export async function loadOrgReportingTimeZone(orgId: string): Promise<string> {
  return resolveReportingTimeZone(await loadOrgTimeZoneSetting(orgId));
}

export class TimeZoneStorageUnavailableError extends Error {
  readonly code = "timezone_storage_unavailable";
  constructor() {
    super("Organization timezone storage is not available (migration 051 not applied).");
    this.name = "TimeZoneStorageUnavailableError";
  }
}

/** Persists a validated timezone (or null to clear). */
export async function saveOrgTimeZoneSetting(
  orgId: string,
  timeZone: string | null,
): Promise<void> {
  try {
    await db.execute(
      sql`UPDATE business_profiles SET timezone = ${timeZone}, updated_at = NOW()
          WHERE org_id = ${orgId}`,
    );
  } catch (err) {
    // 42703 undefined_column: migration 051 not applied yet.
    if ((err as { code?: string })?.code === "42703") throw new TimeZoneStorageUnavailableError();
    throw err;
  }
}
