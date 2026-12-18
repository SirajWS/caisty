import { useEffect, useId, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Building2,
  Check,
  Download,
  Info,
  Languages,
  LayoutGrid,
  Minus,
  Monitor,
  Plus,
  Printer,
  Shield,
  ShoppingBag,
  Vault,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { COMMERCIAL_PREVIEW, formatCurrencyAmount, uniformAnnualSavings, type PaidPlanKey } from "../config/pricing";
import { presentPlanPrice } from "../lib/pricingPresentation";
import { productPagesCopy } from "../lib/translations/productPages";
import { useLanguage } from "../lib/LanguageContext";
import { translations } from "../lib/translations/index";
import { landingTn } from "../lib/translations/landingTn";
import { getSiteMarket } from "../lib/siteMarket";
import { useTheme } from "../lib/theme";
import { uiCopy } from "../lib/uiCopy";
import { useCurrency } from "../lib/useCurrency";
import { applyCaistyPosProductMeta, applyCompanySiteMeta } from "../lib/siteDocumentMeta";
import { DeviceShowcase, PromoPair, Shot, ShotGallery } from "../components/showcase/Showcase";
import { showcaseCopy } from "../lib/translations/showcase";
import { BUSINESS_LANDING_PATH } from "../config/marketingRoutes";
import { ANNUAL_SAVINGS_NOTE, annualSaveLabel, langKey } from "../lib/commercialPreview";

type BillingPeriod = "monthly" | "yearly";


const HARDWARE_ICONS: Record<string, LucideIcon> = {
  pc: Monitor,
  printer: Printer,
  drawer: Vault,
};

const BENTO_ICONS: Record<string, LucideIcon> = {
  offline: WifiOff,
  verticals: ShoppingBag,
  portal: LayoutGrid,
  windows: Monitor,
  i18n: Languages,
  germany: Building2,
};

export default function LandingPage() {
  const { language } = useLanguage();
  const location = useLocation();
  const { theme } = useTheme();
  const { currency } = useCurrency();
  // UI.10: annual-toggle saving computed from config/pricing (preview build only).
  const commonSaving = currency !== "TND" ? uniformAnnualSavings("EUR") : null;
  const annualSaveLabelText = annualSaveLabel(language, commonSaving === null ? null : formatCurrencyAmount(commonSaving, "EUR", language));
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriod>("monthly");
  const market = getSiteMarket();
  const isLight = theme === "light";
  const t = market === "tn" ? landingTn : translations[language].landing;
  const pricingCopy = translations[language].pricing;
  const [openFaq, setOpenFaq] = useState(0);
  const sc = showcaseCopy(language);
  const pp = productPagesCopy(language);

  useEffect(() => {
    applyCaistyPosProductMeta();
    return () => applyCompanySiteMeta();
  }, []);

  useEffect(() => {
    const hash = location.hash.replace(/^#/, "");
    if (!hash) return;
    const el = document.getElementById(hash);
    if (el) {
      window.requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [location.hash, location.pathname]);

  // CLOUD.01: same price presentation as /pricing and Caisty Business (lib/pricingPresentation).
  const planPrice = (plan: PaidPlanKey) => presentPlanPrice(plan, billingPeriod, currency, language);
  const landingPlanPriceLine = (plan: PaidPlanKey) => {
    const price = planPrice(plan);
    if (!price) return pricingCopy.yearlyNotAvailableShort;
    const suffix = price.headlineUnit === "year" ? pricingCopy.priceYearlySuffix : pricingCopy.priceMonthlySuffix;
    const line = `${price.headline}${suffix}`;
    return price.yearlyUnavailable ? `${line} · ${pricingCopy.yearlyNotAvailable}` : line;
  };
  const planSubline = (plan: PaidPlanKey): string => {
    const price = planPrice(plan);
    const registers = price?.registers ? pp.pricing.registers(price.registers) : "";
    if (price?.period === "yearly" && price.annualTotal) {
      return `${registers} · ${pp.pricing.billedAnnually.replace("{{amount}}", price.annualTotal)}`;
    }
    return registers;
  };
  const planSavingNote = (plan: PaidPlanKey): string | undefined => {
    const saving = planPrice(plan)?.saving;
    return saving ? ANNUAL_SAVINGS_NOTE[langKey(language)].replace("{{amount}}", saving) : undefined;
  };

  return (
    <div
      className={`pos-landing marketing-site ${isLight ? "" : "marketing-site--dark"}`}
      style={{ background: "var(--mkt-bg)", color: "var(--mkt-text)" }}
    >
      {/* Hero */}
      <section id="product" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:gap-14 items-center">
            <div className="lp-hero-copy min-w-0">
              <div className="mkt-eyebrow">
                <span className="mkt-eyebrow-dot" aria-hidden />
                {t.hero.badge}
              </div>
              <h1 className="mkt-display m-0">{t.hero.title}</h1>
              <p className="mkt-lead lp-hero-lead m-0">{t.hero.description}</p>
              <div className="flex flex-col sm:flex-row flex-wrap gap-3">
                <Link to="/register" className="mkt-btn-primary mkt-btn-primary--flat">
                  {t.hero.ctaPrimary}
                </Link>
                {market === "tn" ? (
                  <a
                    href="mailto:info@caisty.com?subject=D%C3%A9mo%20Caisty%20POS"
                    className="mkt-btn-secondary"
                  >
                    {t.hero.ctaSecondary}
                  </a>
                ) : (
                  <Link to="/pricing" className="mkt-btn-secondary">
                    {t.hero.ctaSecondary}
                  </Link>
                )}
              </div>
              <p className="text-sm m-0" style={{ color: "var(--mkt-text-subtle)" }}>
                {t.hero.trialTrust}
              </p>
            </div>

            <div className="mkt-hero-frame w-full min-w-0">
              <div className="mkt-hero-frame__chrome" aria-hidden>
                <span className="mkt-hero-frame__dot" />
                <span className="mkt-hero-frame__dot" />
                <span className="mkt-hero-frame__dot" />
              </div>
              <div className="mkt-hero-frame__media">
                <Shot id="pos-sales" alt={sc.hero.posAlt} sizes="(min-width: 1024px) 60vw, 100vw" priority />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* UI.08 — product tour gallery */}
      <section id="tour" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <p className="sc-eyebrow">{sc.pos.galleryEyebrow}</p>
            <h2 className="mkt-section-title m-0">{sc.pos.galleryTitle}</h2>
            <p className="mkt-section-desc m-0">{sc.pos.gallerySubtitle}</p>
          </div>
          <ShotGallery copy={sc.pos} />
        </div>
      </section>

      {/* CLOUD.01 — verified Caisty POS Desktop functions */}
      <section id="functions" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }} aria-labelledby="pos-functions-title">
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <p className="sc-eyebrow">{pp.posDesktop.featuresEyebrow}</p>
            <h2 id="pos-functions-title" className="mkt-section-title m-0">{pp.posDesktop.featuresTitle}</h2>
            <p className="mkt-section-desc m-0">{pp.posDesktop.featuresSubtitle}</p>
          </div>
          <ul className="pp-features" data-testid="pos-desktop-features">
            {pp.posDesktop.features.map((f) => (
              <li key={f.title} className="pp-feature">
                <h3>{f.title}</h3>
                <p>{f.body}</p>
              </li>
            ))}
          </ul>
          <p className="pp-note">
            <Info aria-hidden />
            <span>{pp.posDesktop.hardwareNote}</span>
          </p>
        </div>
      </section>

      {/* Why businesses choose Caisty */}
      <section id="features" className="mkt-section scroll-mt-24" style={{ background: "var(--mkt-bg-muted)" }}>
        <div className="mkt-shell space-y-10">
          <div className="space-y-4 max-w-2xl">
            <h2 className="mkt-section-title m-0">{t.bento.title}</h2>
            <p className="mkt-section-desc m-0">{t.bento.subtitle}</p>
          </div>
          <div className="mkt-bento mkt-bento--features">
            {t.bento.items.map((item) => {
              const Icon = BENTO_ICONS[item.id] ?? LayoutGrid;
              return (
                <article key={item.id} className="mkt-bento-card mkt-bento-card--feature">
                  <div className="mkt-bento-card__icon" aria-hidden>
                    <Icon className="h-5 w-5" strokeWidth={2} />
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pricing */}
      {/* UI.08 — use cases */}
      <section id="use-cases" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell">
          <div className="sc-section-intro">
            <h2 className="mkt-section-title m-0">{sc.pos.useCasesTitle}</h2>
            <p className="mkt-section-desc m-0">{sc.pos.useCasesSubtitle}</p>
          </div>
          <ul className="sc-usecases">
            {sc.pos.useCases.map((u) => (
              <li key={u.title} className="sc-usecase">
                <h3 className="m-0">{u.title}</h3>
                <p className="m-0">{u.body}</p>
              </li>
            ))}
          </ul>
          <p className="sc-connect__link">
            <Link to={BUSINESS_LANDING_PATH} className="sc-text-link">
              {sc.links.businessPage} · {sc.links.learnMore} →
            </Link>
          </p>
        </div>
      </section>

      <section id="pricing" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell space-y-10">
          <div className="space-y-4 max-w-2xl">
            <h2 className="mkt-section-title m-0">{t.plans.title}</h2>
            <p className="mkt-section-desc m-0">{t.plans.intro}</p>
          </div>
          <div className="flex justify-center">
            <div className="inline-flex items-center rounded-full border p-1 text-xs" style={{ borderColor: "var(--mkt-border)", background: "var(--mkt-bg-elevated)" }}>
              <button
                type="button"
                onClick={() => setBillingPeriod("monthly")}
                className="px-3 py-1.5 rounded-full transition border-0 cursor-pointer font-semibold"
                style={{
                  background: billingPeriod === "monthly" ? "var(--mkt-bg-muted)" : "transparent",
                  color: billingPeriod === "monthly" ? "var(--mkt-accent-hover)" : "var(--mkt-text-muted)",
                  fontWeight: billingPeriod === "monthly" ? 700 : 600,
                }}
              >
                {pricingCopy.billing.monthly}
              </button>
              <button
                type="button"
                onClick={() => setBillingPeriod("yearly")}
                className="px-3 py-1.5 rounded-full transition border-0 cursor-pointer font-semibold flex items-center gap-1"
                style={{
                  background: billingPeriod === "yearly" ? "var(--mkt-bg-muted)" : "transparent",
                  color: billingPeriod === "yearly" ? "var(--mkt-accent-hover)" : "var(--mkt-text-muted)",
                  fontWeight: billingPeriod === "yearly" ? 700 : 600,
                }}
              >
                {annualSaveLabelText ? (
                  <span data-testid="pos-annual-save">{annualSaveLabelText}</span>
                ) : (
                  <>
                    {pricingCopy.billing.yearly}
                    <span className="hidden sm:inline text-[10px]" style={{ color: "var(--mkt-accent)" }}>
                      {pricingCopy.billing.discount}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
            <PlanCard name={t.plans.trial.name} badge={t.plans.trial.badge} priceLine={t.plans.trial.priceLine} subline={t.plans.trial.subline} features={t.plans.trial.features} ctaLabel={uiCopy("planCta", language)} />
            <PlanCard
              name={t.plans.starter.name}
              badge={t.plans.starter.badge}
              recommended={t.plans.starter.recommended}
              priceLine={landingPlanPriceLine("starter")}
              subline={planSubline("starter")}
              features={pp.pricing.planFeatures.starter}
              savingNote={planSavingNote("starter")}
              ctaLabel={uiCopy("planCta", language)}
              highlight
            />
            <PlanCard name={t.plans.pro.name} badge={t.plans.pro.badge} priceLine={landingPlanPriceLine("pro")} subline={planSubline("pro")} features={pp.pricing.planFeatures.pro} savingNote={planSavingNote("pro")} ctaLabel={uiCopy("planCta", language)} />
            <PlanCard
              name={t.plans.business.name}
              badge={t.plans.business.badge}
              priceLine={landingPlanPriceLine("business")}
              subline={planSubline("business")}
              features={pp.pricing.planFeatures.business}
              savingNote={planSavingNote("business")}
              ctaLabel={uiCopy("planCta", language)}
            />
          </div>
          <p className="text-sm m-0 max-w-3xl" style={{ color: "var(--mkt-text-subtle)" }} data-testid="pos-plans-note">
            {pp.pricing.sharedLicence}{" "}
            {COMMERCIAL_PREVIEW ? pp.pricing.netNote : t.plans.note}
          </p>
        </div>
      </section>

      {/* Security */}
      <section id="security" className="mkt-section scroll-mt-24" style={{ background: "var(--mkt-bg-muted)" }}>
        <div className="mkt-shell space-y-10">
          <div className="space-y-4 max-w-2xl">
            <h2 className="mkt-section-title m-0">{t.security.title}</h2>
            <p className="mkt-section-desc m-0">{t.security.subtitle}</p>
          </div>
          <div className="mkt-bento mkt-bento--features">
            {t.security.items.map((item) => (
              <article key={item.title} className="mkt-bento-card mkt-bento-card--feature">
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Supported hardware */}
      <DeviceShowcase language={language} />

      <section id="hardware" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }}>
        <div className="mkt-shell space-y-8">
          <div className="space-y-4 max-w-2xl">
            <h2 className="mkt-section-title m-0">{t.supportedHardware.title}</h2>
            <p className="mkt-section-desc m-0">{t.supportedHardware.intro}</p>
          </div>
          <ul className="lp-hw-grid" data-testid="pos-hardware-cards">
            {t.supportedHardware.items.map((item) => {
              const Icon = HARDWARE_ICONS[item.id] ?? Monitor;
              return (
                <li key={item.id} className="lp-hw-card">
                  <span className="lp-hw-card__icon" aria-hidden>
                    <Icon className="h-5 w-5" strokeWidth={1.8} />
                  </span>
                  <h3 className="lp-hw-card__title m-0">{item.title}</h3>
                  <p className="lp-hw-card__body m-0">{item.body}</p>
                </li>
              );
            })}
          </ul>
          <p className="lp-hw-note m-0">
            <Info className="h-4 w-4 shrink-0" aria-hidden />
            <span>{t.supportedHardware.note}</span>
          </p>
        </div>
      </section>

      {/* Deployment */}
      <section id="install" className="mkt-section scroll-mt-24">
        <div className="mkt-shell">
          <div className="grid gap-10 lg:grid-cols-2 lg:gap-14">
            <div className="space-y-8 min-w-0">
              <div className="space-y-4">
                <h2 className="mkt-section-title m-0">{t.deployment.title}</h2>
                <p className="mkt-section-desc m-0">{t.deployment.subtitle}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {t.deployment.platforms.filter((p) => p.status === "available").map((p) => (
                  <span key={p.label} className={`mkt-platform-pill ${p.status === "available" ? "is-available" : ""}`}>
                    {p.label}
                  </span>
                ))}
              </div>
              <ol className="space-y-4 m-0 p-0 list-none">
                {t.deployment.steps.map((step, i) => (
                  <li key={step} className="flex gap-3 items-start text-sm" style={{ color: "var(--mkt-text)" }}>
                    <span className="mkt-step-num">{i + 1}</span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
              <p className="text-sm m-0" style={{ color: "var(--mkt-text-subtle)" }}>
                {t.deployment.noteBefore}{" "}
                <span className="font-semibold" style={{ color: "var(--mkt-text)" }}>
                  {t.deployment.noteHighlight}
                </span>{" "}
                {t.deployment.noteAfter}
              </p>
            </div>
            <div className="mkt-bento m-0 grid-cols-1 gap-3">
              {t.deployment.channels.map((ch) => (
                <article key={ch.title} className="mkt-bento-card">
                  <h3>{ch.title}</h3>
                  <p>{ch.body}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CLOUD.01 — Windows download entry: the installer is delivered through Caisty Business
          (GET /portal/pos/release, official release channel). No public or legacy EXE link. */}
      <section id="download" className="mkt-section scroll-mt-24 border-b" style={{ borderColor: "var(--mkt-border)" }} aria-labelledby="pos-download-title">
        <div className="mkt-shell pp-download" data-testid="pos-download">
          <div className="sc-section-intro" style={{ marginBottom: 0 }}>
            <p className="sc-eyebrow">{pp.posDesktop.download.eyebrow}</p>
            <h2 id="pos-download-title" className="mkt-section-title m-0">{pp.posDesktop.download.title}</h2>
            <p className="mkt-section-desc m-0">{pp.posDesktop.download.text}</p>
            <div className="sc-actions">
              <Link to="/register" className="mkt-btn-primary mkt-btn-primary--flat" data-testid="pos-download-register">
                <Download className="h-4 w-4" aria-hidden /> {pp.posDesktop.download.primary}
              </Link>
              <Link to="/login" className="mkt-btn-secondary" data-testid="pos-download-login">
                {pp.posDesktop.download.secondary}
              </Link>
            </div>
            <p className="text-sm m-0" style={{ color: "var(--mkt-text-subtle)" }}>
              <Check className="inline h-4 w-4 align-text-bottom" aria-hidden /> {pp.posDesktop.download.note}
            </p>
          </div>
          <ol className="pp-download__steps">
            {pp.posDesktop.download.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mkt-section scroll-mt-24" style={{ background: "var(--mkt-bg-muted)" }}>
        <div className="mkt-shell space-y-8">
          <h2 className="mkt-section-title m-0">{t.faq.title}</h2>
          <div className="lp-faq-grid" data-testid="pos-faq-grid">
            {t.faq.items.map((item, idx) => (
              <FaqItem
                key={item.q}
                question={item.q}
                answer={item.a}
                isOpen={openFaq === idx}
                onToggle={() => setOpenFaq((cur) => (cur === idx ? -1 : idx))}
              />
            ))}
          </div>
          <p className="lp-faq-contact m-0">
            {uiCopy("faqMoreQuestions", language)}{" "}
            <Link to="/contact" className="sc-text-link">
              {uiCopy("faqContactUs", language)} →
            </Link>
          </p>
        </div>
      </section>

      {/* Fiscal */}
      <section id="fiscal" className="mkt-section scroll-mt-24">
        <div className="mkt-shell max-w-3xl">
          <div className="mkt-fiscal-box space-y-4 text-sm">
            <h2>
              <Shield className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
              {t.fiscal.title}
            </h2>
            {t.fiscal.paragraphs.map((paragraph) => (
              <p key={paragraph} className="m-0" style={{ color: "var(--mkt-text-muted)" }}>
                {paragraph}
              </p>
            ))}
            <p className="m-0 font-medium" style={{ color: "var(--mkt-text-muted)" }}>
              {t.fiscal.disclaimer}
            </p>
          </div>
        </div>
      </section>

      {/* CTA */}
      <PromoPair language={language} variant="compact" />

      <section className="mkt-cta-band mkt-section">
        <div className="mkt-shell">
          <div className="max-w-2xl mx-auto text-center space-y-6">
            <h2 className="mkt-section-title m-0">{t.cta.headline}</h2>
            <p className="mkt-section-desc mx-auto m-0">{t.cta.subline}</p>
            <div className="flex flex-col sm:flex-row flex-wrap justify-center gap-3 pt-2">
              <Link to="/register" className="mkt-btn-primary mkt-btn-primary--flat">
                {t.cta.ctaPrimary}
              </Link>
              {market === "tn" ? (
                <a href="mailto:info@caisty.com?subject=D%C3%A9mo%20Caisty%20POS" className="mkt-btn-secondary">
                  {t.cta.ctaSecondary}
                </a>
              ) : (
                <Link to="/pricing" className="mkt-btn-secondary">
                  {t.cta.ctaSecondary}
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function FaqItem(props: { question: string; answer: string; isOpen: boolean; onToggle: () => void }) {
  const panelId = useId();
  const triggerId = useId();
  return (
    <div className="mkt-faq-item">
      <button
        type="button"
        id={triggerId}
        className="mkt-faq-trigger"
        aria-expanded={props.isOpen}
        aria-controls={panelId}
        onClick={props.onToggle}
      >
        <span>{props.question}</span>
        <span className="mkt-faq-icon" aria-hidden>
          {props.isOpen ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        </span>
      </button>
      {props.isOpen ? (
        <div id={panelId} role="region" aria-labelledby={triggerId} className="mkt-faq-panel">
          {props.answer}
        </div>
      ) : null}
    </div>
  );
}

function PlanCard(props: {
  name: string;
  badge: string;
  priceLine: string;
  subline: string;
  features: string[];
  highlight?: boolean;
  recommended?: string;
  savingNote?: string;
  ctaLabel?: string;
}) {
  return (
    <div className={`mkt-plan-card ${props.highlight ? "is-highlight" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-bold" style={{ color: "var(--mkt-text)" }}>
          {props.name}
        </div>
        <div className="flex flex-wrap items-center gap-2 justify-end">
          {props.recommended ? <span className="mkt-badge mkt-badge--accent">{props.recommended}</span> : null}
          <span className="mkt-badge">{props.badge}</span>
        </div>
      </div>
      <div className="space-y-1">
        <div className="mkt-plan-price">{props.priceLine}</div>
        <div className="text-sm" style={{ color: "var(--mkt-text-muted)" }}>
          {props.subline}
        </div>
        {props.savingNote ? (
          <div className="text-xs font-semibold" style={{ color: "var(--mkt-accent-hover)" }}>
            {props.savingNote}
          </div>
        ) : null}
      </div>
      {props.features.length > 0 ? (
        <ul className="mkt-list-check">
          {props.features.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      ) : null}
      {props.ctaLabel ? (
        <Link
          to="/register"
          className={`${props.highlight ? "mkt-btn-primary mkt-btn-primary--flat" : "mkt-btn-secondary"} mkt-plan-card__cta`}
          aria-label={`${props.ctaLabel} – ${props.name}`}
        >
          {props.ctaLabel}
        </Link>
      ) : null}
    </div>
  );
}
