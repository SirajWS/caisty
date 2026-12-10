// WAVE2-A — read-only subscription lifecycle / trial status on /portal/billing.
// Reuses the existing billing summary panel styles; renders nothing for
// organizations that are not managed by the lifecycle.
import React from "react";
import { fetchPortalSubscriptionStatus } from "../../lib/portalApi";
import {
  deriveSubscriptionLifecycleView,
  type PortalSubscriptionStatus,
} from "../../lib/billing/subscriptionLifecycleView";
import { getSubscriptionLifecycleCopy } from "../../lib/translations/portal/subscriptionLifecycle";
import { portalLicenseStatusBadge } from "../../lib/portalUi";

export function SubscriptionLifecycleStatus({
  language,
  locale,
  timeZone,
  isLight,
}: {
  language: string;
  locale: string;
  timeZone?: string | null;
  isLight: boolean;
}) {
  const c = getSubscriptionLifecycleCopy(language);
  const [status, setStatus] = React.useState<PortalSubscriptionStatus | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    fetchPortalSubscriptionStatus<PortalSubscriptionStatus>()
      .then((s) => {
        if (!cancelled) setStatus(s);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const view = React.useMemo(
    () => deriveSubscriptionLifecycleView(status, c, locale, timeZone || undefined),
    [status, c, locale, timeZone],
  );

  if (failed) {
    return (
      <section className="dashboard-panel dashboard-panel--wide billing-subscription-summary">
        <p className="billing-payment-empty-text">{c.loadError}</p>
      </section>
    );
  }
  if (!view.visible) return null;

  const noticeClass =
    view.noticeTone === "blocked"
      ? isLight
        ? "border-red-300 bg-red-50 text-red-800"
        : "border-red-700 bg-red-900/40 text-red-100"
      : view.noticeTone === "warning"
        ? isLight
          ? "border-amber-300 bg-amber-50 text-amber-900"
          : "border-amber-500/40 bg-amber-500/15 text-amber-200"
        : "";

  return (
    <section className="dashboard-panel dashboard-panel--wide billing-subscription-summary" aria-label={c.title}>
      <div className="billing-summary-bar">
        <div className="billing-summary-left">
          <span className="billing-summary-plan">{c.title}</span>
          <span className={portalLicenseStatusBadge(view.badgeStatus, isLight)}>{view.stateLabel}</span>
          {view.planLabel ? <span className="billing-summary-interval">{view.planLabel}</span> : null}
        </div>
        <dl className="billing-summary-mid">
          {view.rows.map((row) => (
            <div className="billing-summary-item" key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {view.notice ? (
        <div className={`rounded-xl border px-3 py-2 text-xs ${noticeClass}`}>{view.notice}</div>
      ) : null}
      <p className="billing-payment-empty-text">{view.dataKept}</p>
    </section>
  );
}
