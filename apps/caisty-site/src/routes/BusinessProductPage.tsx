/**
 * UI.08 — public Caisty Business product page (/caisty-business).
 * Marketing only: no authentication, separate from the /portal application.
 */
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Cloud, MonitorSmartphone, RefreshCw, Store } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { useTheme } from "../lib/theme";
import { showcaseCopy } from "../lib/translations/showcase";
import { POS_LANDING_PATH } from "../config/marketingRoutes";
import { applyCompanySiteMeta } from "../lib/siteDocumentMeta";
import {
  AppFrame,
  DeviceFrame,
  FeatureSplit,
  PromoPair,
  Shot,
} from "../components/showcase/Showcase";

const STEP_ICONS = [Store, RefreshCw, Cloud, MonitorSmartphone];

export default function BusinessProductPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const all = showcaseCopy(language);
  const c = all.business;

  useEffect(() => {
    const prev = document.title;
    document.title = `${c.title} – ${c.subtitle}`;
    return () => {
      document.title = prev;
      applyCompanySiteMeta();
    };
  }, [c.title, c.subtitle]);

  return (
    <div
      className={`sc-business-page marketing-site ${isLight ? "" : "marketing-site--dark"}`}
      style={{ background: "var(--mkt-bg)", color: "var(--mkt-text)" }}
    >
      {/* A. Hero */}
      <section className="mkt-section sc-page-hero border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell sc-page-hero__grid">
          <div className="sc-page-hero__copy">
            <div className="mkt-eyebrow">
              <span className="mkt-eyebrow-dot" aria-hidden />
              {c.eyebrow}
            </div>
            <h1 className="mkt-display m-0">{c.title}</h1>
            <p className="mkt-lead m-0">{c.subtitle}</p>
            <div className="sc-actions">
              <Link to="/register" className="mkt-btn-primary">
                {c.ctaPrimary}
              </Link>
              <Link to="/pricing" className="mkt-btn-secondary">
                {c.ctaSecondary}
              </Link>
            </div>
          </div>
          <div className="sc-page-hero__media">
            <AppFrame label={c.title}>
              <Shot id="biz-dashboard" alt={c.heroAlt} priority />
            </AppFrame>
          </div>
        </div>
      </section>

      {/* B–E. Capabilities, alternating */}
      <FeatureSplit {...c.overview} shotId="biz-reports" />
      <FeatureSplit {...c.products} shotId="biz-products" reverse muted />
      <FeatureSplit {...c.team} shotId="biz-employees" />
      <FeatureSplit {...c.devicesLicenses} shotId="biz-devices" reverse muted />

      {/* F. Access from different devices */}
      <section className="mkt-section sc-multi" aria-labelledby="sc-multi-title">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 id="sc-multi-title" className="mkt-section-title m-0">{c.multi.title}</h2>
            <p className="mkt-section-desc m-0">{c.multi.subtitle}</p>
          </div>
          <div className="sc-multi__stage">
            <div className="sc-multi__desktop">
              <DeviceFrame kind="desktop">
                <Shot id="biz-dashboard" alt={c.heroAlt} sizes="(min-width: 1024px) 46vw, 90vw" />
              </DeviceFrame>
            </div>
            <div className="sc-multi__laptop">
              <DeviceFrame kind="laptop">
                <Shot id="biz-laptop" alt={c.heroAlt} sizes="(min-width: 1024px) 34vw, 80vw" />
              </DeviceFrame>
            </div>
            <div className="sc-multi__tablet">
              <DeviceFrame kind="tablet">
                <Shot id="biz-tablet" alt={c.heroAlt} sizes="(min-width: 1024px) 16vw, 40vw" />
              </DeviceFrame>
            </div>
            <div className="sc-multi__phone">
              <DeviceFrame kind="phone">
                <Shot id="biz-mobile" alt={c.heroAlt} sizes="(min-width: 1024px) 10vw, 30vw" />
              </DeviceFrame>
            </div>
          </div>
          <p className="sc-multi__note">{all.devices.facts[1]}</p>
        </div>
      </section>

      {/* G. Connection with Caisty POS */}
      <section className="mkt-section sc-connect" style={{ background: "var(--mkt-bg-muted)" }} aria-labelledby="sc-connect-title">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 id="sc-connect-title" className="mkt-section-title m-0">{c.connection.title}</h2>
            <p className="mkt-section-desc m-0">{c.connection.intro}</p>
          </div>
          <ol className="sc-connect__steps">
            {c.connection.steps.map((step, i) => {
              const Icon = STEP_ICONS[i] ?? Cloud;
              return (
                <li key={step.title} className="sc-connect__step">
                  <span className="sc-connect__icon" aria-hidden>
                    <Icon />
                  </span>
                  <span className="sc-connect__index" aria-hidden>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3 className="m-0">{step.title}</h3>
                  <p className="m-0">{step.body}</p>
                </li>
              );
            })}
          </ol>
          <p className="sc-connect__link">
            <Link to={POS_LANDING_PATH} className="sc-text-link">
              {all.links.posPage} · {all.links.learnMore} <ArrowRight className="sc-flip-rtl" aria-hidden />
            </Link>
          </p>
        </div>
      </section>

      <PromoPair language={language} variant="compact" />

      {/* H. Final CTA */}
      <section className="mkt-cta-band mkt-section">
        <div className="mkt-shell text-center">
          <h2 className="mkt-section-title m-0">{c.cta.title}</h2>
          <p className="mkt-section-desc mx-auto m-0">{c.cta.text}</p>
          <div className="sc-actions sc-actions--center">
            <Link to="/register" className="mkt-btn-primary">
              {c.cta.register}
            </Link>
            <Link to="/login" className="mkt-btn-secondary">
              {c.cta.login}
            </Link>
            <Link to="/pricing" className="mkt-btn-secondary">
              {c.cta.pricing}
            </Link>
            <Link to={POS_LANDING_PATH} className="mkt-btn-secondary">
              {c.cta.pos}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
