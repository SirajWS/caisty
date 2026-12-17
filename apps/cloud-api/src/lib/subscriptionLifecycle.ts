/**
 * WAVE2-A — subscription lifecycle and Free Trial (TRIAL_DAYS) (pure state machine).
 *
 * Design: Caisty-Pos docs/WAVE2-A-SUBSCRIPTION-DESIGN.md. No I/O here.
 *
 * The lifecycle is the commercial entitlement of an ORGANIZATION. It never
 * changes licences, devices, receipts or sales. The only consequence it can
 * have on a register is "no NEW sale may be started" — and only after a
 * communicated end date plus a grace period (or an explicit admin suspension).
 * Sync of completed sales, history and read access are never affected.
 *
 * All instants are UTC (Date / epoch ms). The trial is exactly TRIAL_DAYS × 24 hours.
 */
import { maxDevicesForPlan } from "../config/licensePlans.js";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const TRIAL_DAYS = 60; // QA-043 (FIX.03A): 60-day Core trial
export const TRIAL_DURATION_MS = TRIAL_DAYS * DAY_MS;
export const TRIAL_GRACE_DAYS = 3;
export const PAYMENT_GRACE_DAYS = 7;
export const WARNING_WINDOW_DAYS = 7;
export const MAX_PERIOD_MS = 2 * 366 * DAY_MS;

export const LIFECYCLE_STATES = [
  "trialing",
  "active",
  "past_due",
  "suspended",
  "cancelled",
  "expired",
] as const;
export type LifecycleState = (typeof LIFECYCLE_STATES)[number];

export type EffectiveLifecycleState =
  | "unmanaged"
  | "trialing"
  | "trial_grace"
  | "active"
  | "past_due"
  | "cancel_pending"
  | "suspended"
  | "cancelled"
  | "expired";

export const PAID_PLANS = ["starter", "pro", "business"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export type LifecyclePlan = "trial" | PaidPlan;

export type LifecycleRecord = {
  orgId: string;
  state: LifecycleState;
  plan: LifecyclePlan;
  trialStartedAt: Date | null;
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
  accessEndsAt: Date | null;
  suspendedFrom: LifecycleState | null;
  enforced: boolean;
  revision: number;
};

export type LifecycleAction =
  | { action: "start_trial" }
  | { action: "activate"; plan: unknown; periodEnd?: unknown }
  | { action: "mark_past_due"; graceDays?: unknown }
  | { action: "suspend" }
  | { action: "resume" }
  | { action: "cancel"; atPeriodEnd?: unknown }
  | { action: "expire" }
  | { action: "change_plan"; plan: unknown }
  | { action: "set_enforcement"; enforced: unknown };

export const LIFECYCLE_ACTIONS = [
  "start_trial",
  "activate",
  "mark_past_due",
  "suspend",
  "resume",
  "cancel",
  "expire",
  "change_plan",
  "set_enforcement",
] as const;

export type TransitionResult =
  | { ok: true; next: LifecycleRecord }
  | { ok: false; code: "invalid_transition" | "invalid_request"; message: string };

export function isLifecycleState(v: unknown): v is LifecycleState {
  return typeof v === "string" && (LIFECYCLE_STATES as readonly string[]).includes(v);
}

export function isPaidPlan(v: unknown): v is PaidPlan {
  return typeof v === "string" && (PAID_PLANS as readonly string[]).includes(v);
}

/** Exact 30 × 24 h window in UTC. */
export function computeTrialWindow(startedAt: Date): { trialStartedAt: Date; trialEndsAt: Date } {
  const start = new Date(startedAt.getTime());
  return { trialStartedAt: start, trialEndsAt: new Date(start.getTime() + TRIAL_DURATION_MS) };
}

/** Seat cap of the plan (trial 1, starter 1, pro 3, business 5). */
export function seatLimitForLifecyclePlan(plan: LifecyclePlan): number {
  const n = maxDevicesForPlan(plan);
  return typeof n === "number" && n > 0 ? n : 1;
}

function fail(message: string, code: "invalid_transition" | "invalid_request" = "invalid_transition"): TransitionResult {
  return { ok: false, code, message };
}

function parseFutureDate(raw: unknown, now: Date): Date | null | "invalid" {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string") return "invalid";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "invalid";
  if (d.getTime() <= now.getTime()) return "invalid";
  if (d.getTime() - now.getTime() > MAX_PERIOD_MS) return "invalid";
  return d;
}

/**
 * Pure transition. `current` null = organization without lifecycle row.
 * The caller persists `next` with revision + 1 (optimistic concurrency).
 */
export function applyLifecycleAction(
  current: LifecycleRecord | null,
  input: LifecycleAction,
  ctx: { orgId: string; now: Date },
): TransitionResult {
  const now = new Date(ctx.now.getTime());
  const action = (input as { action?: unknown })?.action;
  if (typeof action !== "string" || !(LIFECYCLE_ACTIONS as readonly string[]).includes(action)) {
    return fail("Unknown action.", "invalid_request");
  }

  if (action === "start_trial") {
    if (current) return fail("This organization already has a subscription lifecycle (the trial is available once).");
    const w = computeTrialWindow(now);
    return {
      ok: true,
      next: {
        orgId: ctx.orgId,
        state: "trialing",
        plan: "trial",
        trialStartedAt: w.trialStartedAt,
        trialEndsAt: w.trialEndsAt,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        graceEndsAt: null,
        accessEndsAt: null,
        suspendedFrom: null,
        enforced: false,
        revision: 0,
      },
    };
  }

  if (!current) return fail("Start a trial or activate the organization first.");
  const base: LifecycleRecord = { ...current };
  const s = current.state;

  switch (action) {
    case "activate": {
      const plan = (input as { plan?: unknown }).plan;
      if (!isPaidPlan(plan)) return fail("plan must be starter, pro or business.", "invalid_request");
      const end = parseFutureDate((input as { periodEnd?: unknown }).periodEnd, now);
      if (end === "invalid") {
        return fail("periodEnd must be an ISO date in the future (at most two years ahead).", "invalid_request");
      }
      return {
        ok: true,
        next: {
          ...base,
          state: "active",
          plan,
          currentPeriodStart: now,
          currentPeriodEnd: end,
          graceEndsAt: null,
          accessEndsAt: null,
          suspendedFrom: null,
        },
      };
    }
    case "mark_past_due": {
      if (s !== "active") return fail("Only an active subscription can become past due.");
      const raw = (input as { graceDays?: unknown }).graceDays;
      const days = raw == null ? PAYMENT_GRACE_DAYS : raw;
      if (typeof days !== "number" || !Number.isInteger(days) || days < 1 || days > 30) {
        return fail("graceDays must be an integer from 1 to 30.", "invalid_request");
      }
      return { ok: true, next: { ...base, state: "past_due", graceEndsAt: new Date(now.getTime() + days * DAY_MS) } };
    }
    case "suspend": {
      if (s !== "trialing" && s !== "active" && s !== "past_due") {
        return fail(`A ${s} subscription cannot be suspended.`);
      }
      return { ok: true, next: { ...base, state: "suspended", suspendedFrom: s } };
    }
    case "resume": {
      if (s !== "suspended" || !current.suspendedFrom) return fail("Only a suspended subscription can be resumed.");
      return { ok: true, next: { ...base, state: current.suspendedFrom, suspendedFrom: null } };
    }
    case "cancel": {
      if (s === "cancelled") return fail("The subscription is already cancelled.");
      const atPeriodEnd = (input as { atPeriodEnd?: unknown }).atPeriodEnd;
      if (atPeriodEnd !== undefined && typeof atPeriodEnd !== "boolean") {
        return fail("atPeriodEnd must be true or false.", "invalid_request");
      }
      let accessEndsAt = now;
      if (atPeriodEnd === true && (s === "active" || s === "past_due" || s === "trialing")) {
        const end = s === "trialing" ? current.trialEndsAt : current.currentPeriodEnd;
        if (end && end.getTime() > now.getTime()) accessEndsAt = end;
      }
      return { ok: true, next: { ...base, state: "cancelled", accessEndsAt, suspendedFrom: null } };
    }
    case "expire": {
      if (s !== "trialing" && s !== "active" && s !== "past_due") return fail(`A ${s} subscription cannot be expired.`);
      return { ok: true, next: { ...base, state: "expired", suspendedFrom: null } };
    }
    case "change_plan": {
      if (s !== "active" && s !== "past_due") return fail("The plan can only be changed on an active or past-due subscription.");
      const plan = (input as { plan?: unknown }).plan;
      if (!isPaidPlan(plan)) return fail("plan must be starter, pro or business.", "invalid_request");
      if (plan === current.plan) return fail("The organization already has this plan.", "invalid_request");
      return { ok: true, next: { ...base, plan } };
    }
    case "set_enforcement": {
      const enforced = (input as { enforced?: unknown }).enforced;
      if (typeof enforced !== "boolean") return fail("enforced must be true or false.", "invalid_request");
      if (enforced === current.enforced) return fail("Enforcement already has this value.", "invalid_request");
      return { ok: true, next: { ...base, enforced } };
    }
    default:
      return fail("Unknown action.", "invalid_request");
  }
}

export type Entitlement = {
  managed: boolean;
  state: EffectiveLifecycleState;
  storedState: LifecycleState | null;
  plan: LifecyclePlan | null;
  enforced: boolean;
  /** Decision for the register: false only when enforced AND the effective state blocks. */
  newSalesAllowed: boolean;
  /** The effective state blocks new sales (whether or not it is enforced). */
  wouldBlockNewSales: boolean;
  /** Always true: history, reports and receipts stay readable. */
  readAccess: true;
  /** Always true: completed and offline sales keep synchronizing. */
  syncCompletedSales: true;
  /** Instant from which new sales stop (null = open-ended / not applicable). */
  salesAllowedUntil: string | null;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  accessEndsAt: string | null;
  /** Whole days until salesAllowedUntil (ceil), null when open-ended or already blocked. */
  daysRemaining: number | null;
  /** Inside the warning window, grace or cancel-pending: show a notice. */
  warning: boolean;
  seatLimit: number | null;
  reasonCode:
    | null
    | "trial_ending"
    | "trial_grace"
    | "trial_expired"
    | "payment_grace"
    | "subscription_expired"
    | "subscription_suspended"
    | "subscription_cancelled"
    | "cancel_pending"
    | "period_ending";
  revision: number;
};

function iso(d: Date | null | undefined): string | null {
  return d ? new Date(d.getTime()).toISOString() : null;
}

export function unmanagedEntitlement(): Entitlement {
  return {
    managed: false,
    state: "unmanaged",
    storedState: null,
    plan: null,
    enforced: false,
    newSalesAllowed: true,
    wouldBlockNewSales: false,
    readAccess: true,
    syncCompletedSales: true,
    salesAllowedUntil: null,
    trialStartedAt: null,
    trialEndsAt: null,
    currentPeriodEnd: null,
    graceEndsAt: null,
    accessEndsAt: null,
    daysRemaining: null,
    warning: false,
    seatLimit: null,
    reasonCode: null,
    revision: 0,
  };
}

/** Pure entitlement at `now`. Fail-closed on corrupt records (unknown state → blocked). */
export function evaluateEntitlement(record: LifecycleRecord | null, now: Date): Entitlement {
  if (!record) return unmanagedEntitlement();
  const t = now.getTime();
  let state: EffectiveLifecycleState;
  let salesUntil: Date | null = null;
  let reasonCode: Entitlement["reasonCode"] = null;

  switch (record.state) {
    case "trialing": {
      const end = record.trialEndsAt;
      if (!end) {
        state = "expired";
        reasonCode = "trial_expired";
        break;
      }
      salesUntil = new Date(end.getTime() + TRIAL_GRACE_DAYS * DAY_MS);
      if (t < end.getTime()) {
        state = "trialing";
      } else if (t < salesUntil.getTime()) {
        state = "trial_grace";
        reasonCode = "trial_grace";
      } else {
        state = "expired";
        reasonCode = "trial_expired";
      }
      break;
    }
    case "active": {
      const end = record.currentPeriodEnd;
      if (!end) {
        state = "active";
        break;
      }
      salesUntil = new Date(end.getTime() + PAYMENT_GRACE_DAYS * DAY_MS);
      if (t < end.getTime()) state = "active";
      else if (t < salesUntil.getTime()) {
        state = "past_due";
        reasonCode = "payment_grace";
      } else {
        state = "expired";
        reasonCode = "subscription_expired";
      }
      break;
    }
    case "past_due": {
      salesUntil = record.graceEndsAt;
      if (salesUntil && t < salesUntil.getTime()) {
        state = "past_due";
        reasonCode = "payment_grace";
      } else {
        state = "expired";
        reasonCode = "subscription_expired";
      }
      break;
    }
    case "suspended":
      state = "suspended";
      reasonCode = "subscription_suspended";
      salesUntil = null;
      break;
    case "cancelled": {
      const end = record.accessEndsAt;
      if (end && t < end.getTime()) {
        state = "cancel_pending";
        reasonCode = "cancel_pending";
        salesUntil = end;
      } else {
        state = "cancelled";
        reasonCode = "subscription_cancelled";
        salesUntil = end;
      }
      break;
    }
    case "expired":
      state = "expired";
      reasonCode = record.plan === "trial" ? "trial_expired" : "subscription_expired";
      break;
    default:
      state = "expired";
      reasonCode = "subscription_expired";
  }

  const blocked = state === "expired" || state === "suspended" || state === "cancelled";
  let daysRemaining: number | null = null;
  if (!blocked && salesUntil) daysRemaining = Math.max(0, Math.ceil((salesUntil.getTime() - t) / DAY_MS));

  // Warning: grace, cancel-pending, or the communicated end is inside the window.
  const boundary =
    state === "trialing" ? record.trialEndsAt : state === "active" ? record.currentPeriodEnd : salesUntil;
  const inWindow = !blocked && boundary != null && boundary.getTime() - t <= WARNING_WINDOW_DAYS * DAY_MS;
  if (!reasonCode && inWindow) reasonCode = state === "trialing" ? "trial_ending" : "period_ending";
  const warning = !blocked && (state === "trial_grace" || state === "past_due" || state === "cancel_pending" || inWindow);

  return {
    managed: true,
    state,
    storedState: record.state,
    plan: record.plan,
    enforced: record.enforced === true,
    newSalesAllowed: !(blocked && record.enforced === true),
    wouldBlockNewSales: blocked,
    readAccess: true,
    syncCompletedSales: true,
    salesAllowedUntil: blocked && state === "suspended" ? null : iso(salesUntil),
    trialStartedAt: iso(record.trialStartedAt),
    trialEndsAt: iso(record.trialEndsAt),
    currentPeriodEnd: iso(record.currentPeriodEnd),
    graceEndsAt: iso(record.graceEndsAt),
    accessEndsAt: iso(record.accessEndsAt),
    daysRemaining,
    warning,
    seatLimit: seatLimitForLifecyclePlan(record.plan),
    reasonCode,
    revision: record.revision,
  };
}

/** Validates the reason every lifecycle change must carry (stored + audited). */
export function validateLifecycleReason(raw: unknown): string | null {
  const reason = typeof raw === "string" ? raw.trim() : "";
  return reason.length >= 10 && reason.length <= 500 ? reason : null;
}
