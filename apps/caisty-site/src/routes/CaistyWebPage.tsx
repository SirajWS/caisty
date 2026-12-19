/**
 * CLOUD.01 / CLOUD.01B — Caisty Web product page (/caisty-web).
 *
 * Caisty Web is the existing, licensed browser platform of the Caisty register
 * (same application as Caisty POS Desktop, same licence and register allowance).
 * The website never links to the register itself and never carries licence data:
 * customers open Caisty Business (/portal/pos, login first) and start Caisty Web
 * there. Whether that launch is configured is decided in Caisty Business
 * (config/posConfig.ts → web.state).
 */
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Check, Globe, KeyRound, Lock, RefreshCw, ShieldCheck, ShoppingCart, type LucideIcon } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { useTheme } from "../lib/theme";
import { productPagesCopy } from "../lib/translations/productPages";
import { applyCompanySiteMeta, applyMarketingPageMeta } from "../lib/siteDocumentMeta";
import { POS_LANDING_PATH, WEB_ACCESS_PATH, WEB_LANDING_PATH } from "../config/marketingRoutes";
import { MarketingPage, ProductStatusBadge } from "../components/products/ProductBits";

const SCOPE_ICONS: LucideIcon[] = [Globe, KeyRound, ShieldCheck, Lock, ShoppingCart, RefreshCw];

export default function CaistyWebPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const c = productPagesCopy(language);
  const w = c.web;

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
              <ProductStatusBadge availability="available" copy={c.status} testId="web-status-badge" />
              <span className="pp-hero__status-text">{w.statusAvailable}</span>
            </div>
            <div className="sc-actions">
              <Link to={WEB_ACCESS_PATH} className="mkt-btn-primary" data-testid="web-open-business">
                {w.openBusiness}
              </Link>
              <Link to="/register" className="mkt-btn-secondary">
                {w.cta.primary}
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
          <ul className="pp-features" data-testid="web-scope">
            {w.scope.map((item, i) => {
              const Icon = SCOPE_ICONS[i] ?? Check;
              return (
                <li key={item.title} className="pp-feature">
                  <span className="pp-feature__icon" aria-hidden>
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

      <section className="mkt-section" aria-labelledby="pp-web-access">
        <div className="mkt-shell pp-two-col">
          <div className="pp-panel" data-testid="web-access">
            <h2 id="pp-web-access" className="pp-panel__title m-0">{w.accessTitle}</h2>
            <ol className="pp-download__steps">
              {w.accessSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <Link to={WEB_ACCESS_PATH} className="sc-text-link">
              {w.openBusiness} →
            </Link>
          </div>
          <div className="pp-panel" data-testid="web-compat">
            <h2 className="pp-panel__title m-0">{w.compatTitle}</h2>
            <ul className="pp-dash-list">
              {w.compatPoints.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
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
