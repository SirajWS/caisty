/**
 * CLOUD.01 — Caisty Web product page (/caisty-web).
 *
 * Caisty Web = browser platform of the Caisty register, same licence allowance as
 * Caisty POS Desktop. Access follows the existing launch flag
 * (VITE_POS_WEB_ENABLED / VITE_POS_WEB_URL in config/posConfig.ts); with the flag
 * off the page shows an honest "in preparation" state and no launch link.
 */
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Check, Globe, KeyRound, Layers, RefreshCw, ShoppingCart, Users } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { useTheme } from "../lib/theme";
import { productPagesCopy } from "../lib/translations/productPages";
import { applyCompanySiteMeta, applyMarketingPageMeta } from "../lib/siteDocumentMeta";
import { getPosReleaseConfig } from "../config/posConfig";
import { POS_LANDING_PATH, WEB_LANDING_PATH } from "../config/marketingRoutes";
import { MarketingPage, ProductStatusBadge } from "../components/products/ProductBits";

const SCOPE_ICONS = [ShoppingCart, Users, RefreshCw];

export default function CaistyWebPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const c = productPagesCopy(language);
  const w = c.web;
  const web = getPosReleaseConfig().web;
  const launched = web.enabled && Boolean(web.url);

  useEffect(() => {
    applyMarketingPageMeta({ title: w.metaTitle, description: w.metaDescription, path: WEB_LANDING_PATH });
    return () => applyCompanySiteMeta();
  }, [w.metaTitle, w.metaDescription]);

  return (
    <MarketingPage className="pp-page pp-web" isLight={theme === "light"}>
      <section className="mkt-section pp-hero border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell pp-hero__split">
          <div className="pp-hero__inner">
            <div className="mkt-eyebrow">
              <span className="mkt-eyebrow-dot" aria-hidden />
              {w.eyebrow}
            </div>
            <h1 className="mkt-display m-0">{w.title}</h1>
            <p className="mkt-lead m-0">{w.subtitle}</p>
            <div className="pp-hero__status">
              <ProductStatusBadge availability={launched ? "available" : "preparing"} copy={c.status} testId="web-status-badge" />
              <span className="pp-hero__status-text">{launched ? w.statusAvailable : w.statusPreparing}</span>
            </div>
            <div className="sc-actions">
              {launched && web.url ? (
                <a href={web.url} className="mkt-btn-primary" data-testid="web-open-link" rel="noopener">
                  {w.open}
                </a>
              ) : (
                <Link to="/register" className="mkt-btn-primary">
                  {w.cta.primary}
                </Link>
              )}
              <Link to="/pricing" className="mkt-btn-secondary">
                {c.overview.cta.secondary}
              </Link>
            </div>
          </div>
          <div className="pp-web-art" aria-hidden>
            <div className="pp-web-art__window">
              <div className="pp-web-art__bar">
                <span />
                <span />
                <span />
                <em>Caisty Web</em>
              </div>
              <div className="pp-web-art__body">
                <div className="pp-web-art__tiles">
                  {Array.from({ length: 9 }).map((_, i) => (
                    <i key={i} />
                  ))}
                </div>
                <div className="pp-web-art__cart">
                  <b />
                  <b />
                  <b />
                  <strong />
                </div>
              </div>
            </div>
            <Globe className="pp-web-art__globe" />
          </div>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="pp-web-shared">
        <div className="mkt-shell">
          <div className="pp-licence" data-testid="web-shared-licence">
            <div className="pp-licence__copy">
              <span className="pp-licence__icon" aria-hidden>
                <KeyRound />
              </span>
              <h2 id="pp-web-shared" className="m-0">{w.sharedTitle}</h2>
              <p className="m-0">{w.sharedBody}</p>
            </div>
            <ul className="pp-checklist">
              {w.sharedPoints.map((point) => (
                <li key={point}>
                  <Check aria-hidden />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="mkt-section" style={{ background: "var(--mkt-bg-muted)" }} aria-labelledby="pp-web-scope">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 id="pp-web-scope" className="mkt-section-title m-0">{w.scopeTitle}</h2>
            <p className="mkt-section-desc m-0">{w.scopeSubtitle}</p>
          </div>
          <ul className="sc-connect__steps">
            {w.scope.map((item, i) => {
              const Icon = SCOPE_ICONS[i] ?? Layers;
              return (
                <li key={item.title} className="sc-connect__step">
                  <span className="sc-connect__icon" aria-hidden>
                    <Icon />
                  </span>
                  <h3 className="m-0">{item.title}</h3>
                  <p className="m-0">{item.body}</p>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="pp-web-limits">
        <div className="mkt-shell pp-two-col">
          <div className="pp-panel" data-testid="web-limits">
            <h2 id="pp-web-limits" className="pp-panel__title m-0">{w.limitsTitle}</h2>
            <p className="pp-panel__text m-0">{w.limitsIntro}</p>
            <ul className="pp-dash-list">
              {w.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </div>
          <div className="pp-panel">
            <h2 className="pp-panel__title m-0">{w.accessTitle}</h2>
            <p className="pp-panel__text m-0">{w.accessBody}</p>
            <Link to={POS_LANDING_PATH} className="sc-text-link">
              {w.cta.secondary} →
            </Link>
          </div>
        </div>
      </section>

      <section className="mkt-cta-band mkt-section">
        <div className="mkt-shell text-center">
          <h2 className="mkt-section-title m-0">{w.cta.title}</h2>
          <p className="mkt-section-desc mx-auto m-0">{w.cta.text}</p>
          <div className="sc-actions sc-actions--center">
            <Link to="/register" className="mkt-btn-primary">
              {w.cta.primary}
            </Link>
            <Link to={POS_LANDING_PATH} className="mkt-btn-secondary">
              {w.cta.secondary}
            </Link>
          </div>
        </div>
      </section>
    </MarketingPage>
  );
}
