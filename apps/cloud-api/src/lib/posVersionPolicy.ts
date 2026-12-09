/**
 * TAX.1 R2 — minimum supported POS version, enforced by Caisty Cloud.
 *
 * Two switches, both required before anything is enforced:
 *
 *   1. Global minimum: env CAISTY_POS_MIN_SUPPORTED_VERSION (strict SemVer, same
 *      rules as POS releases, posReleases/posReleaseVersion.ts). Unset, empty or
 *      invalid → no enforcement anywhere (default).
 *   2. Organization opt-in: org_pos_version_policy.min_version_enforced
 *      (migration 059), default OFF. No row / no 059 → not enforced. Changed
 *      only by a platform superadmin (reason + expectedRevision, audited by the
 *      database). New organizations get it ON at creation only while a global
 *      minimum is set (organizationOnboarding.ts); existing organizations are
 *      never switched by code.
 *
 * Where it applies: GET /pos/financial-gates — the only source of a
 * "checkout allowed" configuration for a register. A register that does not
 * report a version (builds before this release) or reports a lower one gets
 * 426 pos_version_unsupported instead of a configuration. It applies NOWHERE
 * else: POST /pos/sync/batch (completed and offline sales, idempotent), pulls,
 * receipts/history, reports, /pos/config, licence and recovery routes stay
 * available so that no completed sale is ever rejected or lost.
 *
 * The client version travels in the X-Caisty-Pos-Version header (POS
 * cloudApi.js, Desktop and Web: the build version from package.json).
 */
import { sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { compareVersions, parseVersion } from "./posReleases/posReleaseVersion.js";

export const POS_VERSION_HEADER = "x-caisty-pos-version";
export const MIN_POS_VERSION_ENV = "CAISTY_POS_MIN_SUPPORTED_VERSION";

/** Global minimum or null (unset / invalid → no enforcement). */
export function readGlobalMinimumPosVersion(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const raw = String(env[MIN_POS_VERSION_ENV] ?? "").trim();
  if (!raw) return null;
  return parseVersion(raw) ? raw : null;
}

/** Version reported by the register (header), or null when missing/invalid. */
export function readClientPosVersion(headers: Record<string, unknown> | undefined): string | null {
  const raw = headers?.[POS_VERSION_HEADER];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const v = value.trim();
  return parseVersion(v) ? v : null;
}

export type PosVersionDecision = {
  /** Enforcement is active for this organization (global minimum set AND org opted in). */
  enforced: boolean;
  supported: boolean;
  minimumVersion: string | null;
  clientVersion: string | null;
  /** null when supported. */
  code: null | "pos_version_missing" | "pos_version_below_minimum";
};

/** Pure decision matrix. */
export function evaluatePosVersionPolicy(input: {
  globalMinimum: string | null;
  orgEnforced: boolean;
  clientVersion: string | null;
}): PosVersionDecision {
  const minimum = input.globalMinimum && parseVersion(input.globalMinimum) ? input.globalMinimum : null;
  const client = input.clientVersion && parseVersion(input.clientVersion) ? input.clientVersion : null;
  if (!minimum || input.orgEnforced !== true) {
    return { enforced: false, supported: true, minimumVersion: minimum, clientVersion: client, code: null };
  }
  if (!client) {
    return { enforced: true, supported: false, minimumVersion: minimum, clientVersion: null, code: "pos_version_missing" };
  }
  if (compareVersions(client, minimum) < 0) {
    return { enforced: true, supported: false, minimumVersion: minimum, clientVersion: client, code: "pos_version_below_minimum" };
  }
  return { enforced: true, supported: true, minimumVersion: minimum, clientVersion: client, code: null };
}

// ---------------------------------------------------------------------------
// Organization opt-in (migration 059)
// ---------------------------------------------------------------------------

export type OrgPosVersionPolicy = {
  orgId: string;
  minVersionEnforced: boolean;
  changeSource: "admin" | "onboarding" | null;
  /** 0 = never configured (default: not enforced). */
  revision: number;
  updatedAt: string | null;
  /** "server" = stored row; "default" = no row or no 059; "unavailable" = read error. */
  source: "server" | "default" | "unavailable";
};

export type OrgPosVersionPolicyEvent = {
  revision: number;
  minVersionEnforced: boolean;
  previousMinVersionEnforced: boolean;
  changeSource: "admin" | "onboarding";
  changeReason: string;
  updatedByAdminUserId: string;
  updatedAt: string;
};

export const POS_VERSION_POLICY_STORAGE_PROBE = sql`
  SELECT (to_regclass('public.org_pos_version_policy') IS NOT NULL
      AND to_regclass('public.org_pos_version_policy_events') IS NOT NULL) AS ok`;

type Exec = (query: ReturnType<typeof sql>) => Promise<unknown>;
let exec: Exec = (query) => db.execute(query);
let envSource: Record<string, string | undefined> | null = null;

/** Tests only. */
export function __setPosVersionPolicyDepsForTests(deps: {
  exec?: Exec | null;
  env?: Record<string, string | undefined> | null;
}): void {
  if ("exec" in deps) exec = deps.exec ?? ((query) => db.execute(query));
  if ("env" in deps) envSource = deps.env ?? null;
}

export function currentGlobalMinimumPosVersion(): string | null {
  return readGlobalMinimumPosVersion(envSource ?? process.env);
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

function iso(value: unknown): string | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function defaultOrgPosVersionPolicy(
  orgId: string,
  source: OrgPosVersionPolicy["source"] = "default",
): OrgPosVersionPolicy {
  return { orgId, minVersionEnforced: false, changeSource: null, revision: 0, updatedAt: null, source };
}

async function storageAvailable(): Promise<boolean | null> {
  try {
    return rowsOf<{ ok: boolean }>(await exec(POS_VERSION_POLICY_STORAGE_PROBE))[0]?.ok === true;
  } catch {
    return null;
  }
}

/** Never throws. Missing 059 = default (not enforced); read error = unavailable. */
export async function loadOrgPosVersionPolicy(orgId: string): Promise<OrgPosVersionPolicy> {
  if (!orgId) return defaultOrgPosVersionPolicy("", "unavailable");
  const storage = await storageAvailable();
  if (storage === null) return defaultOrgPosVersionPolicy(orgId, "unavailable");
  if (!storage) return defaultOrgPosVersionPolicy(orgId, "default");
  try {
    const row = rowsOf<{
      org_id: string;
      min_version_enforced: boolean;
      change_source: string;
      revision: number;
      updated_at: unknown;
    }>(
      await exec(sql`
        SELECT org_id, min_version_enforced, change_source, revision, updated_at
        FROM org_pos_version_policy WHERE org_id = ${orgId} LIMIT 1`),
    )[0];
    if (!row) return defaultOrgPosVersionPolicy(orgId, "default");
    if (String(row.org_id) !== orgId) return defaultOrgPosVersionPolicy(orgId, "unavailable");
    return {
      orgId,
      minVersionEnforced: row.min_version_enforced === true,
      changeSource: row.change_source === "onboarding" ? "onboarding" : "admin",
      revision: Number(row.revision) || 0,
      updatedAt: iso(row.updated_at),
      source: "server",
    };
  } catch {
    return defaultOrgPosVersionPolicy(orgId, "unavailable");
  }
}

export type PosVersionCheck =
  | { status: "ok"; decision: PosVersionDecision }
  | { status: "unavailable"; minimumVersion: string };

/**
 * Decision for one request. Without a global minimum nothing is read (no
 * enforcement anywhere). With one, an unreadable organization setting is
 * "unavailable" (the caller answers 503, never "checkout allowed").
 */
export async function checkPosVersionForOrg(orgId: string, clientVersion: string | null): Promise<PosVersionCheck> {
  const globalMinimum = currentGlobalMinimumPosVersion();
  if (!globalMinimum) {
    return {
      status: "ok",
      decision: evaluatePosVersionPolicy({ globalMinimum: null, orgEnforced: false, clientVersion }),
    };
  }
  const policy = await loadOrgPosVersionPolicy(orgId);
  if (policy.source === "unavailable") return { status: "unavailable", minimumVersion: globalMinimum };
  return {
    status: "ok",
    decision: evaluatePosVersionPolicy({ globalMinimum, orgEnforced: policy.minVersionEnforced, clientVersion }),
  };
}

export async function listOrgPosVersionPolicyEvents(orgId: string): Promise<OrgPosVersionPolicyEvent[]> {
  if (!(await storageAvailable())) return [];
  const rows = rowsOf<Record<string, unknown>>(
    await exec(sql`
      SELECT revision, min_version_enforced, previous_min_version_enforced, change_source,
             change_reason, updated_by_admin_user_id, updated_at
      FROM org_pos_version_policy_events WHERE org_id = ${orgId}
      ORDER BY revision DESC LIMIT 100`),
  );
  return rows.map((r) => ({
    revision: Number(r.revision),
    minVersionEnforced: r.min_version_enforced === true,
    previousMinVersionEnforced: r.previous_min_version_enforced === true,
    changeSource: r.change_source === "onboarding" ? ("onboarding" as const) : ("admin" as const),
    changeReason: String(r.change_reason ?? ""),
    updatedByAdminUserId: String(r.updated_by_admin_user_id ?? ""),
    updatedAt: iso(r.updated_at) ?? "",
  }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SaveOrgPosVersionPolicyInput = {
  orgId: string;
  adminUserId: string;
  expectedRevision: unknown;
  minVersionEnforced: unknown;
  reason: unknown;
};

export type SaveOrgPosVersionPolicyResult =
  | { ok: true; policy: OrgPosVersionPolicy }
  | { ok: false; code: "invalid_request"; message: string }
  | { ok: false; code: "org_not_found" }
  | { ok: false; code: "revision_conflict"; current: OrgPosVersionPolicy }
  | { ok: false; code: "policy_storage_missing"; message: string }
  | { ok: false; code: "unavailable" };

export function validatePosVersionPolicyChange(input: SaveOrgPosVersionPolicyInput):
  | { ok: true; expectedRevision: number; enforced: boolean; reason: string }
  | { ok: false; message: string } {
  if (!UUID.test(String(input.orgId || ""))) return { ok: false, message: "orgId must be a UUID." };
  if (!UUID.test(String(input.adminUserId || ""))) return { ok: false, message: "Administrator required." };
  const expected = input.expectedRevision;
  if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0) {
    return { ok: false, message: "expectedRevision must be a non-negative integer." };
  }
  if (typeof input.minVersionEnforced !== "boolean") {
    return { ok: false, message: "minVersionEnforced must be given explicitly as true or false." };
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) {
    return { ok: false, message: "A reason of 10 to 500 characters is required." };
  }
  return { ok: true, expectedRevision: expected, enforced: input.minVersionEnforced, reason };
}

/** Superadmin change; the database (059) writes the audit event. */
export async function saveOrgPosVersionPolicy(
  input: SaveOrgPosVersionPolicyInput,
): Promise<SaveOrgPosVersionPolicyResult> {
  const valid = validatePosVersionPolicyChange(input);
  if (!valid.ok) return { ok: false, code: "invalid_request", message: valid.message };
  const storage = await storageAvailable();
  if (storage === null) return { ok: false, code: "unavailable" };
  if (!storage) {
    return { ok: false, code: "policy_storage_missing", message: "The minimum POS version setting needs migration 059." };
  }
  try {
    const org = rowsOf<{ id: string }>(await exec(sql`SELECT id FROM orgs WHERE id = ${input.orgId} LIMIT 1`));
    if (!org[0]) return { ok: false, code: "org_not_found" };
    const before = await loadOrgPosVersionPolicy(input.orgId);
    if (before.source === "unavailable") return { ok: false, code: "unavailable" };
    if (before.revision !== valid.expectedRevision) return { ok: false, code: "revision_conflict", current: before };
    const written = rowsOf(
      await exec(
        valid.expectedRevision === 0
          ? sql`
            INSERT INTO org_pos_version_policy (org_id, min_version_enforced, revision, change_source,
              change_reason, updated_by_admin_user_id)
            VALUES (${input.orgId}, ${valid.enforced}, 1, 'admin', ${valid.reason}, ${input.adminUserId})
            ON CONFLICT (org_id) DO NOTHING
            RETURNING org_id`
          : sql`
            UPDATE org_pos_version_policy
            SET min_version_enforced = ${valid.enforced},
                revision = revision + 1,
                change_source = 'admin',
                change_reason = ${valid.reason},
                updated_by_admin_user_id = ${input.adminUserId}
            WHERE org_id = ${input.orgId} AND revision = ${valid.expectedRevision}
            RETURNING org_id`,
      ),
    );
    const current = await loadOrgPosVersionPolicy(input.orgId);
    if (written.length === 0) return { ok: false, code: "revision_conflict", current };
    return { ok: true, policy: current };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

/** 426 body for a register that may not receive a checkout configuration. */
export function posVersionUnsupportedPayload(
  decision: PosVersionDecision,
  device: { orgId: string; deviceId: string },
) {
  return {
    ok: false as const,
    code: "pos_version_unsupported" as const,
    reason: decision.code,
    minimumVersion: decision.minimumVersion,
    clientVersion: decision.clientVersion,
    orgId: device.orgId,
    deviceId: device.deviceId,
    message:
      "This POS version is no longer supported for new sales. Update Caisty POS; completed sales still synchronize.",
  };
}
