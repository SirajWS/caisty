// CLOUD.01 — small Caisty Vision discovery card on Plans & Billing.
// Informational only: Coming Soon badge and a Learn More link to the public
// product page. No module store, price, selection or checkout.
import { Link } from "react-router-dom";
import { MonitorPlay } from "lucide-react";
import { VISION_LANDING_PATH } from "../../config/marketingRoutes";

export function VisionDiscoveryCard({
  title,
  body,
  badge,
  learnMore,
}: {
  title: string;
  body: string;
  badge: string;
  learnMore: string;
}) {
  return (
    <section className="dashboard-panel billing-discovery" data-testid="billing-vision-discovery">
      <div className="billing-discovery__art" aria-hidden>
        <svg viewBox="0 0 120 80" className="billing-discovery__svg">
          <rect x="4" y="6" width="112" height="62" rx="8" className="bd-frame" />
          <rect x="11" y="13" width="54" height="48" rx="4" className="bd-zone" />
          <rect x="70" y="13" width="39" height="26" rx="4" className="bd-accent bd-soft" />
          <rect x="70" y="43" width="39" height="18" rx="4" className="bd-accent" />
          <rect x="16" y="22" width="30" height="4" rx="2" className="bd-ink" />
          <rect x="16" y="31" width="38" height="4" rx="2" className="bd-ink" />
          <rect x="16" y="40" width="26" height="4" rx="2" className="bd-ink" />
          <rect x="54" y="68" width="12" height="8" className="bd-stand" />
        </svg>
        <MonitorPlay className="billing-discovery__icon" size={18} />
      </div>
      <div className="billing-discovery__body">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="dashboard-panel-title m-0">{title}</h2>
          <span className="rounded-full border px-2 py-0.5 text-xs opacity-80" data-testid="billing-vision-badge">
            {badge}
          </span>
        </div>
        <p className="dashboard-muted m-0 text-sm">{body}</p>
        <Link to={VISION_LANDING_PATH} className="billing-discovery__link" data-testid="billing-vision-learn-more">
          {learnMore} <span aria-hidden className="sc-flip-rtl inline-block">→</span>
        </Link>
      </div>
    </section>
  );
}
