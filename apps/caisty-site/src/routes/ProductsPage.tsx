/**
 * CLOUD.01 — public product overview (/products).
 * Core 1.0: Caisty POS Desktop + Caisty Web (one licence) + Caisty Business (included).
 * Future (Coming Soon, not purchasable): Caisty Vision, Fiscal Pack Germany.
 */
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, LayoutDashboard, Monitor, MonitorPlay, ShieldCheck, Globe } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { useTheme } from "../lib/theme";
import { productPagesCopy } from "../lib/translations/productPages";
import { applyCompanySiteMeta, applyMarketingPageMeta } from "../lib/siteDocumentMeta";
import { FISCAL_PACK_GERMANY_NAME, productCatalog, type ProductId } from "../config/products";
import { PRODUCTS_PATH } from "../config/marketingRoutes";
import { MarketingPage, ProductStatusBadge } from "../components/products/ProductBits";

const ICONS: Record<ProductId, LucideIcon> = {
  posDesktop: Monitor,
  web: Globe,
  business: LayoutDashboard,
  vision: MonitorPlay,
};

export default function ProductsPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const c = productPagesCopy(language);
  const catalog = productCatalog();
  const core = catalog.filter((p) => p.id !== "vision");
  const vision = catalog.find((p) => p.id === "vision");

  useEffect(() => {
    applyMarketingPageMeta({ title: c.overview.metaTitle, description: c.overview.metaDescription, path: PRODUCTS_PATH });
    return () => applyCompanySiteMeta();
  }, [c.overview.metaTitle, c.overview.metaDescription]);

  return (
    <MarketingPage className="pp-page pp-products" isLight={theme === "light"}>
      <section className="mkt-section pp-hero border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell pp-hero__inner">
          <div className="mkt-eyebrow">
            <span className="mkt-eyebrow-dot" aria-hidden />
            {c.overview.eyebrow}
          </div>
          <h1 className="mkt-display m-0">{c.overview.title}</h1>
          <p className="mkt-lead m-0">{c.overview.subtitle}</p>
        </div>
      </section>

      <section className="mkt-section" aria-labelledby="pp-core-title">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 id="pp-core-title" className="mkt-section-title m-0">{c.overview.coreTitle}</h2>
            <p className="mkt-section-desc m-0">{c.overview.coreSubtitle}</p>
          </div>
          <ul className="pp-cards" data-testid="products-core-grid">
            {core.map((p) => {
              const Icon = ICONS[p.id];
              const copy = c.products[p.id];
              return (
                <li key={p.id} className="pp-card" data-testid={`products-card-${p.id}`}>
                  <div className="pp-card__top">
                    <span className="pp-card__icon" aria-hidden>
                      <Icon />
                    </span>
                    {p.id === "business" ? (
                      <span className="pp-status pp-status--included">{c.status.included}</span>
                    ) : (
                      <ProductStatusBadge availability={p.availability} copy={c.status} />
                    )}
                  </div>
                  <h3 className="pp-card__title m-0">{p.name}</h3>
                  <p className="pp-card__tagline m-0">{copy.tagline}</p>
                  <p className="pp-card__body m-0">{copy.body}</p>
                  <Link to={p.path} className="sc-text-link pp-card__link">
                    {c.overview.learnMore} <ArrowRight className="sc-flip-rtl" aria-hidden />
                    <span className="sr-only"> – {p.name}</span>
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="pp-licence" data-testid="products-licence-note">
            <div className="pp-licence__copy">
              <h3 className="m-0">{c.overview.licence.title}</h3>
              <p className="m-0">{c.overview.licence.body}</p>
            </div>
            <ul className="pp-checklist">
              {c.overview.licence.points.map((point) => (
                <li key={point}>
                  <Check aria-hidden />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="mkt-section pp-future" style={{ background: "var(--mkt-bg-muted)" }} aria-labelledby="pp-future-title">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 id="pp-future-title" className="mkt-section-title m-0">{c.overview.futureTitle}</h2>
            <p className="mkt-section-desc m-0">{c.overview.futureSubtitle}</p>
          </div>
          <ul className="pp-cards pp-cards--two" data-testid="products-future-grid">
            {vision ? (
              <li className="pp-card pp-card--soon" data-testid="products-card-vision">
                <div className="pp-card__top">
                  <span className="pp-card__icon" aria-hidden>
                    <MonitorPlay />
                  </span>
                  <ProductStatusBadge availability="soon" copy={c.status} />
                </div>
                <h3 className="pp-card__title m-0">{vision.name}</h3>
                <p className="pp-card__tagline m-0">{c.products.vision.tagline}</p>
                <p className="pp-card__body m-0">{c.products.vision.body}</p>
                <Link to={vision.path} className="sc-text-link pp-card__link">
                  {c.overview.learnMore} <ArrowRight className="sc-flip-rtl" aria-hidden />
                  <span className="sr-only"> – {vision.name}</span>
                </Link>
              </li>
            ) : null}
            <li className="pp-card pp-card--soon" data-testid="products-card-fiscal">
              <div className="pp-card__top">
                <span className="pp-card__icon" aria-hidden>
                  <ShieldCheck />
                </span>
                <ProductStatusBadge availability="soon" copy={c.status} />
              </div>
              <h3 className="pp-card__title m-0">{FISCAL_PACK_GERMANY_NAME}</h3>
              <p className="pp-card__body m-0">{c.overview.fiscalBody}</p>
            </li>
          </ul>
        </div>
      </section>

      <section className="mkt-cta-band mkt-section">
        <div className="mkt-shell text-center">
          <h2 className="mkt-section-title m-0">{c.overview.cta.title}</h2>
          <p className="mkt-section-desc mx-auto m-0">{c.overview.cta.text}</p>
          <div className="sc-actions sc-actions--center">
            <Link to="/register" className="mkt-btn-primary">
              {c.overview.cta.primary}
            </Link>
            <Link to="/pricing" className="mkt-btn-secondary">
              {c.overview.cta.secondary}
            </Link>
          </div>
        </div>
      </section>
    </MarketingPage>
  );
}
