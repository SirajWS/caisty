/**
 * CLOUD.01 — Caisty Vision informational page (/caisty-vision).
 *
 * Coming Soon only: no authentication, dashboard, module store, layout editor,
 * checkout, subscription, prices or hardware claims. The illustration is an
 * abstract concept drawing, not a product screenshot.
 */
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Check, ChefHat, Megaphone, MonitorPlay, Ticket, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { useTheme } from "../lib/theme";
import { productPagesCopy, type ProductPagesCopy } from "../lib/translations/productPages";
import { applyCompanySiteMeta, applyMarketingPageMeta } from "../lib/siteDocumentMeta";
import { CONTACT_PATH, PRODUCTS_PATH, VISION_LANDING_PATH } from "../config/marketingRoutes";
import { MarketingPage, ProductStatusBadge } from "../components/products/ProductBits";

const MODULE_ICONS: Record<"menu" | "ads" | "pickup" | "kitchen", LucideIcon> = {
  menu: UtensilsCrossed,
  ads: Megaphone,
  pickup: Ticket,
  kitchen: ChefHat,
};

function VisionConceptArt({ v }: { v: ProductPagesCopy["vision"] }) {
  return (
    <figure className="pp-vision-art m-0" data-testid="vision-concept-art">
      <svg viewBox="0 0 560 340" role="img" aria-label={v.illustrationAlt} className="pp-vision-art__svg">
        {/* public screen */}
        <rect x="8" y="14" width="380" height="232" rx="16" className="pv-frame" />
        <rect x="22" y="28" width="210" height="204" rx="10" className="pv-zone pv-zone--menu" />
        <rect x="244" y="28" width="130" height="118" rx="10" className="pv-zone pv-zone--ads" />
        <rect x="244" y="156" width="130" height="76" rx="10" className="pv-zone pv-zone--pickup" />
        {/* menu lines */}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i}>
            <rect x="38" y={74 + i * 24} width="120" height="8" rx="4" className="pv-ink" />
            <rect x="182" y={74 + i * 24} width="34" height="8" rx="4" className="pv-accent" />
          </g>
        ))}
        <text x="38" y="56" className="pv-label">{v.zoneMenu}</text>
        <circle cx="309" cy="92" r="26" className="pv-accent pv-soft" />
        <text x="258" y="50" className="pv-label">{v.zoneAds}</text>
        <text x="258" y="178" className="pv-label">{v.zonePickup}</text>
        <text x="258" y="214" className="pv-num">A12 · B07</text>
        <rect x="168" y="246" width="60" height="22" className="pv-stand" />
        <rect x="128" y="266" width="140" height="10" rx="5" className="pv-stand" />
        <text x="198" y="304" textAnchor="middle" className="pv-caption">{v.screenLabel}</text>
        {/* kitchen screen */}
        <rect x="410" y="74" width="142" height="172" rx="14" className="pv-frame" />
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x="422" y={88 + i * 50} width="118" height="40" rx="8" className="pv-zone pv-zone--kitchen" />
            <rect x="432" y={98 + i * 50} width="56" height="7" rx="3.5" className="pv-ink" />
            <rect x="432" y={112 + i * 50} width="84" height="7" rx="3.5" className="pv-ink pv-soft" />
          </g>
        ))}
        <rect x="466" y="246" width="30" height="20" className="pv-stand" />
        <text x="481" y="304" textAnchor="middle" className="pv-caption">{v.kitchenLabel}</text>
      </svg>
    </figure>
  );
}

export default function CaistyVisionPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const c = productPagesCopy(language);
  const v = c.vision;

  useEffect(() => {
    applyMarketingPageMeta({ title: v.metaTitle, description: v.metaDescription, path: VISION_LANDING_PATH });
    return () => applyCompanySiteMeta();
  }, [v.metaTitle, v.metaDescription]);

  return (
    <MarketingPage className="pp-page pp-vision" isLight={theme === "light"}>
      <section className="mkt-section pp-hero border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell pp-hero__split">
          <div className="pp-hero__inner">
            <div className="mkt-eyebrow">
              <span className="mkt-eyebrow-dot" aria-hidden />
              {v.eyebrow}
            </div>
            <h1 className="mkt-display m-0">{v.title}</h1>
            <p className="mkt-lead m-0">{v.subtitle}</p>
            <div className="pp-hero__status">
              <ProductStatusBadge availability="soon" copy={c.status} testId="vision-status-badge" />
            </div>
            <div className="sc-actions">
              <Link to={CONTACT_PATH} className="mkt-btn-primary">
                {v.cta.primary}
              </Link>
              <Link to={PRODUCTS_PATH} className="mkt-btn-secondary">
                {v.cta.secondary}
              </Link>
            </div>
          </div>
          <VisionConceptArt v={v} />
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="pp-vision-concept">
        <div className="mkt-shell">
          <div className="pp-licence">
            <div className="pp-licence__copy">
              <span className="pp-licence__icon" aria-hidden>
                <MonitorPlay />
              </span>
              <h2 id="pp-vision-concept" className="m-0">{v.conceptTitle}</h2>
              <p className="m-0">{v.conceptBody}</p>
            </div>
            <ul className="pp-checklist">
              {v.conceptPoints.map((point) => (
                <li key={point}>
                  <Check aria-hidden />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="mkt-section" style={{ background: "var(--mkt-bg-muted)" }} aria-labelledby="pp-vision-modules">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 id="pp-vision-modules" className="mkt-section-title m-0">{v.modulesTitle}</h2>
            <p className="mkt-section-desc m-0">{v.modulesSubtitle}</p>
          </div>
          <ul className="pp-cards pp-cards--four" data-testid="vision-modules">
            {v.modules.map((m) => {
              const Icon = MODULE_ICONS[m.id];
              return (
                <li key={m.id} className="pp-card pp-card--soon" data-testid={`vision-module-${m.id}`}>
                  <div className="pp-card__top">
                    <span className="pp-card__icon" aria-hidden>
                      <Icon />
                    </span>
                    <ProductStatusBadge availability="soon" copy={c.status} />
                  </div>
                  <h3 className="pp-card__title m-0">{m.title}</h3>
                  <p className="pp-card__body m-0">{m.body}</p>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="pp-vision-managed">
        <div className="mkt-shell pp-two-col">
          <div className="pp-panel">
            <h2 id="pp-vision-managed" className="pp-panel__title m-0">{v.managedTitle}</h2>
            <p className="pp-panel__text m-0">{v.managedBody}</p>
          </div>
          <div className="pp-panel pp-panel--note" data-testid="vision-status-note">
            <h2 className="pp-panel__title m-0">{v.noteTitle}</h2>
            <p className="pp-panel__text m-0">{v.note}</p>
          </div>
        </div>
      </section>

      <section className="mkt-cta-band mkt-section">
        <div className="mkt-shell text-center">
          <h2 className="mkt-section-title m-0">{v.cta.title}</h2>
          <p className="mkt-section-desc mx-auto m-0">{v.cta.text}</p>
          <div className="sc-actions sc-actions--center">
            <Link to={CONTACT_PATH} className="mkt-btn-primary">
              {v.cta.primary}
            </Link>
            <Link to={PRODUCTS_PATH} className="mkt-btn-secondary">
              {v.cta.secondary}
            </Link>
          </div>
        </div>
      </section>
    </MarketingPage>
  );
}
