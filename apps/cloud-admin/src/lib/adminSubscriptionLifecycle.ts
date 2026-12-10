// WAVE2-A — Caisty Admin read-only view of an organization's subscription lifecycle
// (GET /admin/orgs/:orgId/subscription-lifecycle). Transitions are API-only in this wave.
import type { StatusPillTone } from "../components/ui/StatusPill";

export type AdminLifecycleEntitlement = {
  managed: boolean;
  state: string;
  storedState: string | null;
  plan: string | null;
  enforced: boolean;
  newSalesAllowed: boolean;
  wouldBlockNewSales: boolean;
  salesAllowedUntil: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  accessEndsAt: string | null;
  seatLimit: number | null;
  revision: number;
};

export type AdminLifecycleEvent = {
  revision: number;
  action: string;
  state: string;
  previousState: string | null;
  plan: string;
  enforced: boolean;
  changeSource: string;
  changeReason: string;
  updatedAt: string;
};

export type AdminLifecycleResponse = {
  ok: boolean;
  entitlement?: AdminLifecycleEntitlement;
  events?: AdminLifecycleEvent[];
};

export const LIFECYCLE_STATE_LABELS: Record<string, string> = {
  unmanaged: "Not managed (legacy)",
  trialing: "Free trial",
  trial_grace: "Trial ended · grace",
  active: "Active",
  past_due: "Past due · grace",
  cancel_pending: "Cancelled · until end date",
  suspended: "Suspended",
  cancelled: "Cancelled",
  expired: "Expired",
};

export function lifecycleStateTone(e: Pick<AdminLifecycleEntitlement, "state" | "wouldBlockNewSales">): StatusPillTone {
  if (e.state === "unmanaged") return "gray";
  if (e.state === "suspended" || (e.wouldBlockNewSales && e.state !== "cancelled")) return "red";
  if (e.state === "cancelled") return "gray";
  if (e.state === "trial_grace" || e.state === "past_due" || e.state === "cancel_pending") return "amber";
  return "green";
}

/** One-line description of what the registers may do. */
export function lifecycleSalesSummary(e: AdminLifecycleEntitlement): string {
  if (!e.managed) return "Not managed by the lifecycle: registers are never restricted.";
  if (e.wouldBlockNewSales && e.enforced) return "New sales blocked on registers (sync, history and reports unaffected).";
  if (e.wouldBlockNewSales) return "Would block new sales, but enforcement is OFF for this organization.";
  return e.enforced ? "New sales allowed (enforced)." : "New sales allowed (enforcement OFF).";
}

export function adminLifecyclePath(orgId: string): string {
  return `/admin/orgs/${encodeURIComponent(orgId)}/subscription-lifecycle`;
}
