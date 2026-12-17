import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useLanguage } from "../lib/LanguageContext";
import { translations } from "../lib/translations/index";
import { companyTn } from "../lib/translations/companyTn";
import { getSiteMarket } from "../lib/siteMarket";
import { useTheme } from "../lib/theme";
import { BUSINESS_LANDING_PATH, CONTACT_PATH, POS_LANDING_PATH, STAFF_LANDING_PATH } from "../config/marketingRoutes";
import { DeviceShowcase, HeroShowcase, PromoPair } from "../components/showcase/Showcase";
import { LayoutDashboard, MonitorPlay, Store, UsersRound, type LucideIcon } from "lucide-react";
import { showcaseCopy } from "../lib/translations/showcase";

const PRODUCT_ICONS: Record<string, LucideIcon> = {
  pos: Store,
  business: LayoutDashboard,
  vision: MonitorPlay,
  staff: UsersRound,
};

const PRODUCT_LINKS: Record<string, string> = {
  pos: POS_LANDING_PATH,
  business: BUSINESS_LANDING_PATH,
  staff: STAFF_LANDING_PATH,
};
import { applyCompanySiteMeta } from "../lib/siteDocumentMeta";

export default function CompanyPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const market = getSiteMarket();
  const isLight = theme === "light";
  const t = market === "tn" ? companyTn : translations[language].company;

  useEffect(() => {
    applyCompanySiteMeta();
  }, []);

  const aboutParagraphs = t.about.body.split("\n\n").filter(Boolean);

  return (
    <div
      className={`company-page marketing-site ${isLight ? "" : "marketing-site--dark"}`}
      style={{ background: "var(--mkt-bg)" }}
    >
      {/* A. Company Hero — Phase 1B depth probe (CSS only; no screenshots) */}
      <section
        className="mkt-section company-page__hero company-page__hero--depth border-b"
        style={{ borderColor: "var(--mkt-border)" }}
      >
        <div className="company-page__hero-atmosphere" aria-hidden />
        <div className="mkt-shell company-page__shell company-page__hero-shell">
          <div className="company-page__hero-grid">
            <div className="company-page__hero-copy">
              <div className="mkt-eyebrow">
                <span className="mkt-eyebrow-dot" aria-hidden />
                {t.hero.badge}
              </div>
              <h1 className="mkt-display company-page__hero-title m-0">{t.hero.headline}</h1>
              <p className="mkt-lead company-page__read m-0">{t.hero.subtitle}</p>
              <p className="company-page__hero-ecosystem m-0">{showcaseCopy(language).hero.caption}</p>
              <div className="company-page__hero-actions">
                <a href="#products" className="mkt-btn-primary">
                  {t.hero.ctaProducts}
                </a>
                <a href="#about" className="mkt-btn-secondary">
                  {t.hero.ctaAbout}
                </a>
              </div>
            </div>

            <div className="company-page__hero-showcase">
              <HeroShowcase language={language} />
            </div>
          </div>
        </div>
      </section>

      {/* B. Trust strip */}
      <section
        className="company-page__trust-bar"
        style={{ background: "var(--mkt-bg-muted)", borderColor: "var(--mkt-border)" }}
      >
        <div className="mkt-shell company-page__shell">
          <ul className="company-page__trust-list">
            {t.trustBar.items.map((item) => (
              <li key={item} className="company-page__trust-item">
                <span className="company-page__trust-mark" aria-hidden />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* C. Product ecosystem */}
      <section id="products" className="mkt-section company-page__platform scroll-mt-24">
        <div className="mkt-shell company-page__shell">
          <div className="company-page__section-intro">
            <h2 className="mkt-section-title company-page__h2 m-0">{t.platform.title}</h2>
            <p className="mkt-section-desc company-page__read m-0">{t.platform.subtitle}</p>
          </div>
          <ul className="company-page__product-rows cp-products" data-testid="company-product-grid">
            {t.platform.products.map((product, index) => {
              const Icon = PRODUCT_ICONS[product.id] ?? Store;
              const soon = product.id === "staff" || product.id === "vision";
              return (
                <li
                  key={product.id}
                  className={`company-page__product-row cp-product${soon ? " company-page__product-row--soon cp-product--soon" : ""}`}
                >
                  <div className="cp-product__top">
                    <span className="cp-product__icon" aria-hidden>
                      <Icon />
                    </span>
                    <span className="cp-product__index" aria-hidden>
                      {String(index + 1).padStart(2, "0")}
                    </span>
                  </div>
                  <div className="company-page__product-row-head">
                    <h3 className="company-page__product-row-title m-0">{product.title}</h3>
                    <span className={`company-page__product-row-status cp-status${soon ? " cp-status--soon" : " cp-status--available"}`}>
                      {product.status}
                    </span>
                  </div>
                  <p className="company-page__product-row-body m-0">{product.body}</p>
                  {PRODUCT_LINKS[product.id] ? (
                    <Link to={PRODUCT_LINKS[product.id]} className="sc-text-link company-page__product-row-link">
                      {showcaseCopy(language).links.learnMore} <span aria-hidden>→</span>
                      <span className="sr-only"> – {product.title}</span>
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <DeviceShowcase language={language} compact />

      <PromoPair language={language} variant="compact" />

      {/* D. Capabilities */}
      <section className="mkt-section company-page__capabilities" aria-labelledby="company-capabilities-heading">
        <div className="mkt-shell company-page__shell">
          <div className="company-page__section-intro">
            <p className="company-page__capabilities-eyebrow m-0">{t.capabilities.eyebrow}</p>
            <h2 id="company-capabilities-heading" className="mkt-section-title company-page__h2 m-0">
              {t.capabilities.title}
            </h2>
            <p className="mkt-section-desc company-page__read m-0">{t.capabilities.intro}</p>
          </div>
          <ol className="company-page__capability-list">
            {t.capabilities.items.map((item, index) => (
              <li key={item.title} className="company-page__capability">
                <span className="company-page__capability-index" aria-hidden>
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="company-page__capability-copy">
                  <h3 className="m-0">{item.title}</h3>
                  <p className="m-0">{item.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* About */}
      <section
        id="about"
        className="mkt-section company-page__about-section scroll-mt-24 border-b"
        style={{ borderColor: "var(--mkt-border)", background: "var(--mkt-bg-muted)" }}
      >
        <div className="mkt-shell company-page__shell">
          <div className="company-page__about">
            <div className="company-page__about-copy">
              <h2 className="mkt-section-title company-page__h2 m-0">{t.about.title}</h2>
              {aboutParagraphs.map((paragraph) => (
                <p key={paragraph.slice(0, 32)} className="company-page__body company-page__read m-0">
                  {paragraph}
                </p>
              ))}
            </div>
            <ol className="company-page__values">
              {t.about.values.map((value, index) => (
                <li key={value.title} className="company-page__value">
                  <span className="company-page__value-index" aria-hidden>
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="company-page__value-copy">
                    <h3 className="m-0">{value.title}</h3>
                    <p className="m-0">{value.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="mkt-cta-band mkt-section company-page__cta">
        <div className="mkt-shell company-page__shell">
          <div className="company-page__cta-inner">
            <h2 className="mkt-section-title company-page__h2 m-0">{t.cta.headline}</h2>
            <p className="mkt-section-desc company-page__read m-0">{t.cta.subline}</p>
            <div className="company-page__hero-actions company-page__hero-actions--center">
              <a href="#products" className="mkt-btn-primary">
                {t.cta.ctaProducts}
              </a>
              <Link to={CONTACT_PATH} className="mkt-btn-secondary">
                {t.cta.ctaContact}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
