/**
 * WAVE2-A — organization subscription lifecycle storage (migration 058).
 *
 * Reads never throw: no 058 or no row = unmanaged (never blocked); a read
 * error = "unavailable" (callers answer 503, never "allowed"). Writes use the
 * stored revision for optimistic concurrency; the database (058 triggers)
 * enforces the 720-hour trial, immutable trial dates, sources and writes the
 * append-only audit events.
 *
 * Nothing here touches licences, devices, receipts or sales.
 */
import { sql } from "drizzle-orm";

import { db } from "../db/client.js";
import {
  applyLifecycleAction,
  evaluateEntitlement,
  isLifecycleState,
  isPaidPlan,
  validateLifecycleReason,
  type Entitlement,
  type LifecycleAction,
  type LifecyclePlan,
  type LifecycleRecord,
  TRIAL_DAYS,
} from "./subscriptionLifecycle.js";

export const SUBSCRIPTION_LIFECYCLE_STORAGE_PROBE = sql`
  SELECT (to_regclass('public.org_subscription_lifecycle') IS NOT NULL
      AND to_regclass('public.org_subscription_lifecycle_events') IS NOT NULL) AS ok`;

/** Global switch for the self-service TRIAL_DAYS trial path (default off). */
export const SUBSCRIPTION_LIFECYCLE_ENV = "CAISTY_SUBSCRIPTION_LIFECYCLE";

type Exec = (query: ReturnType<typeof sql>) => Promise<unknown>;
let exec: Exec = (query) => db.execute(query);
let envSource: Record<string, string | undefined> | null = null;

/** Tests only. */
export function __setSubscriptionLifecycleDepsForTests(deps: {
  exec?: Exec | null;
  env?: Record<string, string | undefined> | null;
}): void {
  if ("exec" in deps) exec = deps.exec ?? ((query) => db.execute(query));
  if ("env" in deps) envSource = deps.env ?? null;
}

export function isSelfServiceLifecycleTrialEnabled(): boolean {
  const raw = String((envSource ?? process.env)[SUBSCRIPTION_LIFECYCLE_ENV] ?? "").trim().toLowerCase();
  return raw === "on" || raw === "1" || raw === "true";
}

function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const rows = (result as { rows?: unknown })?.rows;
  return Array.isArray(rows) ? (rows as T[]) : [];
}

function toDate(value: unknown): Date | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function iso(value: unknown): string | null {
  const d = toDate(value);
  return d ? d.toISOString() : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLANS = new Set(["trial", "starter", "pro", "business"]);

export type StoredLifecycle = {
  source: "server" | "default" | "unavailable";
  record: LifecycleRecord | null;
  changeSource: "admin" | "self_service" | null;
  lastAction: string | null;
  updatedAt: string | null;
  createdAt: string | null;
};

export type LifecycleEvent = {
  revision: number;
  action: string;
  state: string;
  previousState: string | null;
  plan: string;
  previousPlan: string | null;
  enforced: boolean;
  previousEnforced: boolean | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  accessEndsAt: string | null;
  changeSource: "admin" | "self_service";
  changeReason: string;
  updatedByAdminUserId: string | null;
  updatedAt: string;
};

async function storageAvailable(run: Exec = exec): Promise<boolean | null> {
  try {
    return rowsOf<{ ok: boolean }>(await run(SUBSCRIPTION_LIFECYCLE_STORAGE_PROBE))[0]?.ok === true;
  } catch {
    return null;
  }
}

type Row = Record<string, unknown>;

/** Maps a stored row; null when it is not a well-formed lifecycle row. */
export function mapLifecycleRow(row: Row, orgId: string): LifecycleRecord | null {
  if (String(row.org_id) !== orgId) return null;
  const state = row.state;
  const plan = String(row.plan ?? "");
  if (!isLifecycleState(state) || !PLANS.has(plan)) return null;
  const suspendedFrom = row.suspended_from == null ? null : row.suspended_from;
  if (suspendedFrom !== null && !isLifecycleState(suspendedFrom)) return null;
  const revision = Number(row.revision);
  if (!Number.isInteger(revision) || revision < 1) return null;
  return {
    orgId,
    state,
    plan: plan as LifecyclePlan,
    trialStartedAt: toDate(row.trial_started_at),
    trialEndsAt: toDate(row.trial_ends_at),
    currentPeriodStart: toDate(row.current_period_start),
    currentPeriodEnd: toDate(row.current_period_end),
    graceEndsAt: toDate(row.grace_ends_at),
    accessEndsAt: toDate(row.access_ends_at),
    suspendedFrom,
    enforced: row.enforced === true,
    revision,
  };
}

const SELECT_COLUMNS = sql`org_id, state, plan, trial_started_at, trial_ends_at, current_period_start,
  current_period_end, grace_ends_at, access_ends_at, suspended_from, enforced, last_action, revision,
  change_source, created_at, updated_at`;

export async function loadOrgSubscriptionLifecycle(orgId: string): Promise<StoredLifecycle> {
  const none = (source: StoredLifecycle["source"]): StoredLifecycle => ({
    source,
    record: null,
    changeSource: null,
    lastAction: null,
    updatedAt: null,
    createdAt: null,
  });
  if (!UUID.test(String(orgId || ""))) return none("unavailable");
  const storage = await storageAvailable();
  if (storage === null) return none("unavailable");
  if (!storage) return none("default");
  try {
    const row = rowsOf<Row>(
      await exec(sql`SELECT ${SELECT_COLUMNS} FROM org_subscription_lifecycle WHERE org_id = ${orgId} LIMIT 1`),
    )[0];
    if (!row) return none("default");
    const record = mapLifecycleRow(row, orgId);
    // A row that cannot be read is NOT "unmanaged" (that would unblock it).
    if (!record) return none("unavailable");
    return {
      source: "server",
      record,
      changeSource: row.change_source === "self_service" ? "self_service" : "admin",
      lastAction: row.last_action == null ? null : String(row.last_action),
      updatedAt: iso(row.updated_at),
      createdAt: iso(row.created_at),
    };
  } catch {
    return none("unavailable");
  }
}

export type EntitlementCheck =
  | { status: "ok"; entitlement: Entitlement; source: "server" | "default" }
  | { status: "unavailable" };

/** Entitlement of an organization at `now`. Unreadable → unavailable (never "allowed"). */
export async function loadOrgEntitlement(orgId: string, now: Date = new Date()): Promise<EntitlementCheck> {
  const stored = await loadOrgSubscriptionLifecycle(orgId);
  if (stored.source === "unavailable") return { status: "unavailable" };
  const record = await withPaidLicenseOverTrial(stored.record, orgId, now);
  if (record === "unavailable") return { status: "unavailable" };
  return { status: "ok", entitlement: evaluateEntitlement(record, now), source: stored.source };
}

/**
 * CLOUD.01D.2: a payment converts the trial licence in place, but the lifecycle row can
 * only be changed by an administrator (058 source check). Until a payment-driven
 * lifecycle write exists, a TRIAL lifecycle (trialing or expired, never suspended or
 * cancelled) is read as active on the paid plan while the organization holds a currently
 * valid, active, subscription-backed paid licence. Stored data is not modified.
 */
async function withPaidLicenseOverTrial(
  record: LifecycleRecord | null,
  orgId: string,
  now: Date,
): Promise<LifecycleRecord | null | "unavailable"> {
  if (!record || record.plan !== "trial" || (record.state !== "trialing" && record.state !== "expired")) {
    return record;
  }
  try {
    const paid = rowsOf<{ plan: string; valid_until: unknown }>(
      await exec(sql`
        SELECT plan, valid_until FROM licenses
         WHERE org_id = ${orgId} AND status = 'active' AND subscription_id IS NOT NULL
           AND plan IN ('starter', 'pro', 'business')
           AND (valid_until IS NULL OR valid_until > ${now.toISOString()})
         ORDER BY valid_until DESC NULLS FIRST
         LIMIT 1`),
    )[0];
    if (!paid || !isPaidPlan(paid.plan)) return record;
    return {
      ...record,
      state: "active",
      plan: paid.plan,
      currentPeriodStart: null,
      currentPeriodEnd: toDate(paid.valid_until),
      graceEndsAt: null,
      accessEndsAt: null,
      suspendedFrom: null,
    };
  } catch {
    return "unavailable";
  }
}

export async function listOrgSubscriptionLifecycleEvents(orgId: string): Promise<LifecycleEvent[]> {
  if (!UUID.test(String(orgId || ""))) return [];
  if (!(await storageAvailable())) return [];
  const rows = rowsOf<Row>(
    await exec(sql`
      SELECT revision, action, state, previous_state, plan, previous_plan, enforced, previous_enforced,
             trial_ends_at, current_period_end, grace_ends_at, access_ends_at,
             change_source, change_reason, updated_by_admin_user_id, updated_at
      FROM org_subscription_lifecycle_events WHERE org_id = ${orgId}
      ORDER BY revision DESC LIMIT 100`),
  );
  return rows.map((r) => ({
    revision: Number(r.revision),
    action: String(r.action ?? ""),
    state: String(r.state ?? ""),
    previousState: r.previous_state == null ? null : String(r.previous_state),
    plan: String(r.plan ?? ""),
    previousPlan: r.previous_plan == null ? null : String(r.previous_plan),
    enforced: r.enforced === true,
    previousEnforced: r.previous_enforced == null ? null : r.previous_enforced === true,
    trialEndsAt: iso(r.trial_ends_at),
    currentPeriodEnd: iso(r.current_period_end),
    graceEndsAt: iso(r.grace_ends_at),
    accessEndsAt: iso(r.access_ends_at),
    changeSource: r.change_source === "self_service" ? ("self_service" as const) : ("admin" as const),
    changeReason: String(r.change_reason ?? ""),
    updatedByAdminUserId: r.updated_by_admin_user_id == null ? null : String(r.updated_by_admin_user_id),
    updatedAt: iso(r.updated_at) ?? "",
  }));
}

export type LifecycleChangeResult =
  | { ok: true; lifecycle: StoredLifecycle; entitlement: Entitlement }
  | { ok: false; code: "invalid_request"; message: string }
  | { ok: false; code: "invalid_transition"; message: string }
  | { ok: false; code: "org_not_found" }
  | { ok: false; code: "revision_conflict"; current: StoredLifecycle }
  | { ok: false; code: "lifecycle_storage_missing"; message: string }
  | { ok: false; code: "unavailable" };

function insertStatement(next: LifecycleRecord, action: string, source: "admin" | "self_service", reason: string, adminUserId: string | null) {
  return sql`
    INSERT INTO org_subscription_lifecycle (org_id, state, plan, trial_started_at, trial_ends_at,
      current_period_start, current_period_end, grace_ends_at, access_ends_at, suspended_from, enforced,
      last_action, revision, change_source, change_reason, updated_by_admin_user_id)
    VALUES (${next.orgId}, ${next.state}, ${next.plan}, ${iso(next.trialStartedAt)}, ${iso(next.trialEndsAt)},
      ${iso(next.currentPeriodStart)}, ${iso(next.currentPeriodEnd)}, ${iso(next.graceEndsAt)},
      ${iso(next.accessEndsAt)}, ${next.suspendedFrom}, ${next.enforced}, ${action}, 1, ${source},
      ${reason}, ${adminUserId})
    ON CONFLICT (org_id) DO NOTHING
    RETURNING org_id`;
}

/** Superadmin change; the database (058) writes the audit event. */
export async function applyOrgSubscriptionLifecycleAction(input: {
  orgId: string;
  adminUserId: string;
  expectedRevision: unknown;
  reason: unknown;
  action: LifecycleAction;
  now?: Date;
}): Promise<LifecycleChangeResult> {
  const now = input.now ?? new Date();
  if (!UUID.test(String(input.orgId || ""))) return { ok: false, code: "invalid_request", message: "orgId must be a UUID." };
  if (!UUID.test(String(input.adminUserId || ""))) return { ok: false, code: "invalid_request", message: "Administrator required." };
  const expected = input.expectedRevision;
  if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0) {
    return { ok: false, code: "invalid_request", message: "expectedRevision must be a non-negative integer." };
  }
  const reason = validateLifecycleReason(input.reason);
  if (!reason) return { ok: false, code: "invalid_request", message: "A reason of 10 to 500 characters is required." };

  const storage = await storageAvailable();
  if (storage === null) return { ok: false, code: "unavailable" };
  if (!storage) {
    return { ok: false, code: "lifecycle_storage_missing", message: "The subscription lifecycle needs migration 058." };
  }
  try {
    const org = rowsOf<{ id: string }>(await exec(sql`SELECT id FROM orgs WHERE id = ${input.orgId} LIMIT 1`));
    if (!org[0]) return { ok: false, code: "org_not_found" };
    const before = await loadOrgSubscriptionLifecycle(input.orgId);
    if (before.source === "unavailable") return { ok: false, code: "unavailable" };
    const beforeRevision = before.record?.revision ?? 0;
    if (beforeRevision !== expected) return { ok: false, code: "revision_conflict", current: before };

    const transition = applyLifecycleAction(before.record, input.action, { orgId: input.orgId, now });
    if (!transition.ok) return transition;
    const next = transition.next;
    const action = input.action.action;

    const written = rowsOf(
      await exec(
        expected === 0
          ? insertStatement(next, action, "admin", reason, input.adminUserId)
          : sql`
            UPDATE org_subscription_lifecycle
            SET state = ${next.state},
                plan = ${next.plan},
                current_period_start = ${iso(next.currentPeriodStart)},
                current_period_end = ${iso(next.currentPeriodEnd)},
                grace_ends_at = ${iso(next.graceEndsAt)},
                access_ends_at = ${iso(next.accessEndsAt)},
                suspended_from = ${next.suspendedFrom},
                enforced = ${next.enforced},
                last_action = ${action},
                revision = revision + 1,
                change_source = 'admin',
                change_reason = ${reason},
                updated_by_admin_user_id = ${input.adminUserId}
            WHERE org_id = ${input.orgId} AND revision = ${expected}
            RETURNING org_id`,
      ),
    );
    const current = await loadOrgSubscriptionLifecycle(input.orgId);
    if (written.length === 0) return { ok: false, code: "revision_conflict", current };
    if (current.source !== "server") return { ok: false, code: "unavailable" };
    return { ok: true, lifecycle: current, entitlement: evaluateEntitlement(current.record, now) };
  } catch {
    return { ok: false, code: "unavailable" };
  }
}

/**
 * Self-service TRIAL_DAYS trial (Business Portal), enforced from the start. Runs on
 * the caller's executor so it can share the transaction that issues the trial
 * licence. Returns "exists" when the organization already has a lifecycle
 * (one trial per organization).
 */
export async function insertSelfServiceTrialLifecycle(
  run: Exec,
  orgId: string,
  now: Date = new Date(),
): Promise<"created" | "exists"> {
  const t = applyLifecycleAction(null, { action: "start_trial" }, { orgId, now });
  if (!t.ok) throw new Error(t.message);
  const next = { ...t.next, enforced: true };
  const written = rowsOf(
    await run(insertStatement(next, "start_trial", "self_service", `Self-service ${TRIAL_DAYS}-day free trial started in the Business Portal.`, null)),
  );
  return written.length > 0 ? "created" : "exists";
}

/** True when 058 is present (callers decide whether the lifecycle path applies). */
export async function subscriptionLifecycleStorageReady(run: Exec = exec): Promise<boolean | null> {
  return storageAvailable(run);
}
