// WAVE2-A — read-only view of GET /portal/subscription-status (pure).
import type { SubscriptionLifecycleCopy } from "../translations/portal/subscriptionLifecycle";

export type PortalSubscriptionStatus = {
  ok: boolean;
  managed: boolean;
  state: string;
  plan: string | null;
  enforced: boolean;
  newSalesAllowed: boolean;
  wouldBlockNewSales: boolean;
  salesAllowedUntil: string | null;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  daysRemaining: number | null;
  warning: boolean;
  seatLimit: number | null;
};

export type SubscriptionLifecycleView = {
  /** null → render nothing (organization not managed by the lifecycle). */
  visible: boolean;
  stateLabel: string;
  /** Maps onto the existing licence status badge tones. */
  badgeStatus: "active" | "expired" | "revoked";
  planLabel: string | null;
  rows: Array<{ label: string; value: string }>;
  notice: string | null;
  noticeTone: "info" | "warning" | "blocked";
  dataKept: string;
};

function fmt(iso: string | null, locale: string, timeZone?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function deriveSubscriptionLifecycleView(
  status: PortalSubscriptionStatus | null,
  c: SubscriptionLifecycleCopy,
  locale: string,
  timeZone?: string,
): SubscriptionLifecycleView {
  const empty: SubscriptionLifecycleView = {
    visible: false,
    stateLabel: "",
    badgeStatus: "active",
    planLabel: null,
    rows: [],
    notice: null,
    noticeTone: "info",
    dataKept: c.dataKept,
  };
  if (!status || status.ok !== true || status.managed !== true) return empty;

  const stateLabels: Record<string, string> = {
    trialing: c.stateTrialing,
    trial_grace: c.stateTrialGrace,
    active: c.stateActive,
    past_due: c.statePastDue,
    cancel_pending: c.stateCancelPending,
    suspended: c.stateSuspended,
    cancelled: c.stateCancelled,
    expired: c.stateExpired,
  };
  const planLabels: Record<string, string> = {
    trial: c.planTrial,
    starter: c.planStarter,
    pro: c.planPro,
    business: c.planBusiness,
  };
  const blocked = status.wouldBlockNewSales === true;
  const badgeStatus: SubscriptionLifecycleView["badgeStatus"] =
    status.state === "suspended" || status.state === "cancelled" ? "revoked" : blocked || status.warning ? "expired" : "active";

  const rows: SubscriptionLifecycleView["rows"] = [];
  const trialEnds = fmt(status.trialEndsAt, locale, timeZone);
  if (trialEnds && (status.state === "trialing" || status.state === "trial_grace" || status.plan === "trial")) {
    rows.push({ label: c.trialEndsLabel, value: trialEnds });
  }
  const periodEnds = fmt(status.currentPeriodEnd, locale, timeZone);
  if (periodEnds && status.plan !== "trial") rows.push({ label: c.periodEndsLabel, value: periodEnds });
  const salesUntil = fmt(status.salesAllowedUntil, locale, timeZone);
  if (salesUntil && !blocked) {
    const days = status.daysRemaining != null ? ` · ${c.daysRemaining.replace("{{days}}", String(status.daysRemaining))}` : "";
    rows.push({ label: c.salesUntilLabel, value: `${salesUntil}${days}` });
  }
  if (status.seatLimit != null) rows.push({ label: c.devicesLabel, value: String(status.seatLimit) });

  let notice: string | null = null;
  let noticeTone: SubscriptionLifecycleView["noticeTone"] = "info";
  if (blocked) {
    notice = status.enforced ? c.noticeBlocked : c.noticeNotEnforced;
    noticeTone = status.enforced ? "blocked" : "info";
  } else if (status.warning && salesUntil) {
    notice = c.noticeWarning.replace("{{date}}", salesUntil);
    noticeTone = "warning";
  }

  return {
    visible: true,
    stateLabel: stateLabels[status.state] ?? status.state,
    badgeStatus,
    planLabel: status.plan ? planLabels[status.plan] ?? status.plan : null,
    rows,
    notice,
    noticeTone,
    dataKept: c.dataKept,
  };
}
