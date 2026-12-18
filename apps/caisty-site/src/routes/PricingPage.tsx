import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Info, KeyRound } from "lucide-react";
import {
  COMMERCIAL_PREVIEW,
  formatCurrencyAmount,
  uniformAnnualSavings,
  type Currency,
  type PaidPlanKey,
} from "../config/pricing";
import { presentPlanPrice } from "../lib/pricingPresentation";
import { productPagesCopy } from "../lib/translations/productPages";
import { useCurrency } from "../lib/useCurrency";
import { useLanguage } from "../lib/LanguageContext";
import { translations } from "../lib/translations/index";
import { useTheme } from "../lib/theme";
import { PricingAddOns } from "../components/pricing/PricingAddOns";
import { FiscalGermanyCard, TrialCard } from "../components/showcase/Showcase";
import { ANNUAL_SAVINGS_NOTE, annualSaveLabel, langKey } from "../lib/commercialPreview";
import { uiCopy } from "../lib/uiCopy";

type BillingPeriod = "monthly" | "yearly";

export default function PricingPage() {
  const [billing, setBilling] = useState<BillingPeriod>("monthly");
  const { currency } = useCurrency();
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const t = translations[language].pricing;
  const isTnd = currency === "TND";
  // UI.10: the toggle names a saving only when it is computed from config and equal for every plan.
  const commonSaving = isTnd ? null : uniformAnnualSavings("EUR");
  const saveLabel = annualSaveLabel(language, commonSaving === null ? null : formatCurrencyAmount(commonSaving, "EUR", language));

  const pageBg = isLight ? "bg-white text-slate-900" : "bg-[#0b0b0d] text-slate-50";
  const pp = productPagesCopy(language);

  return (
    <div className={`min-h-screen ${pageBg}`}>
      <section className="max-w-5xl mx-auto px-4 pt-20 pb-16 space-y-8">
        <header className="text-center space-y-3">
          <h1
            className={`text-3xl sm:text-4xl font-semibold tracking-tight ${
              isLight ? "text-[#0b0b0d]" : "text-slate-50"
            }`}
          >
            {t.title}
          </h1>
          <p
            className={`text-sm max-w-2xl mx-auto leading-relaxed ${
              isLight ? "text-slate-600" : "text-slate-300"
            }`}
          >
            {t.description}
          </p>
          {COMMERCIAL_PREVIEW ? (
            <p className="m-0" data-testid="pricing-preview-badge">
              <span
                className={`inline-flex items-center rounded-full border border-dashed px-3 py-1 text-[11px] font-semibold ${
                  isLight ? "border-orange-400/70 bg-orange-50 text-orange-800" : "border-orange-400/50 bg-orange-500/10 text-orange-200"
                }`}
              >
                {pp.pricing.previewBadge}
              </span>
            </p>
          ) : null}
        </header>

        <section className="flex justify-center">
          <div
            role="group"
            aria-label={`${t.billing.monthly} / ${t.billing.yearly}`}
            className={`inline-flex items-center rounded-full border p-1 text-[11px] sm:text-xs ${
              isLight ? "border-slate-200 bg-slate-50" : "border-slate-700 bg-slate-900/80"
            }`}
          >
            <button
              type="button"
              aria-pressed={billing === "monthly"}
              onClick={() => setBilling("monthly")}
              className={[
                "px-3 py-1.5 rounded-full transition",
                billing === "monthly"
                  ? isLight
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80"
                    : "bg-slate-800 text-slate-50"
                  : isLight
                    ? "text-slate-500"
                    : "text-slate-400",
              ].join(" ")}
            >
              {t.billing.monthly}
            </button>
            <button
              type="button"
              aria-pressed={billing === "yearly"}
              onClick={() => setBilling("yearly")}
              className={[
                "px-3 py-1.5 rounded-full transition flex items-center gap-1",
                billing === "yearly"
                  ? isLight
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80"
                    : "bg-slate-800 text-slate-50"
                  : isLight
                    ? "text-slate-600"
                    : "text-slate-400",
              ].join(" ")}
            >
              {saveLabel ? (
                <span data-testid="pricing-annual-save">{saveLabel}</span>
              ) : (
                <>
                  {t.billing.yearly}
                  <span
                    className={`hidden sm:inline text-[10px] ${
                      isLight ? "text-orange-600" : "text-orange-300"
                    }`}
                  >
                    {t.billing.discount}
                  </span>
                </>
              )}
            </button>
          </div>
        </section>

        <div className="grid gap-6 md:grid-cols-3 items-stretch" data-testid="pricing-plan-grid">
          <PlanCard
            title={t.plans.starter.title}
            badge={t.plans.starter.badge}
            billing={billing}
            plan="starter"
            displayCurrency={currency}
            description={t.plans.starter.description}
            features={pp.pricing.planFeatures.starter}
            highlight
          />

          <PlanCard
            title={t.plans.pro.title}
            badge={t.plans.pro.badge}
            billing={billing}
            plan="pro"
            displayCurrency={currency}
            description={t.plans.pro.description}
            features={pp.pricing.planFeatures.pro}
          />

          <PlanCard
            title={t.plans.business.title}
            badge={t.plans.business.badge}
            billing={billing}
            plan="business"
            displayCurrency={currency}
            description={t.plans.business.description}
            features={pp.pricing.planFeatures.business}
          />
        </div>

        <div
          className={`flex flex-col gap-4 rounded-2xl border px-5 py-5 sm:flex-row sm:items-start sm:gap-8 ${
            isLight ? "border-orange-200 bg-orange-50/50" : "border-orange-500/25 bg-orange-500/5"
          }`}
          data-testid="pricing-included"
        >
          <div className="space-y-2 sm:max-w-sm">
            <div className={`flex items-center gap-2 text-sm font-semibold ${isLight ? "text-[#0b0b0d]" : "text-slate-50"}`}>
              <KeyRound className="h-4 w-4 text-orange-600" aria-hidden />
              {pp.pricing.includedTitle}
            </div>
            <p className={`m-0 text-xs leading-relaxed ${isLight ? "text-slate-600" : "text-slate-300"}`} data-testid="pricing-shared-licence">
              {pp.pricing.sharedLicence}
            </p>
          </div>
          <ul className={`m-0 grid flex-1 list-none gap-2 p-0 text-sm sm:grid-cols-2 ${isLight ? "text-slate-800" : "text-slate-200"}`}>
            {pp.pricing.included.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <Check className="mt-[2px] h-4 w-4 shrink-0 text-orange-600" strokeWidth={3} aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p
          className={`pricing-plan-note flex items-start gap-2 rounded-2xl border px-4 py-3 text-xs sm:text-sm m-0 ${
            isLight ? "border-slate-200 bg-slate-50/80 text-slate-600" : "border-slate-700/80 bg-slate-900/50 text-slate-300"
          }`}
          data-testid="pricing-plan-change-note"
        >
          <Info className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
          <span>{t.planNote}</span>
        </p>

        <div className="sc-promo-pair__grid sc-promo-pair__grid--pricing" data-testid="pricing-promo-pair">
          <TrialCard language={language} variant="full" />
          <FiscalGermanyCard language={language} variant="full" />
        </div>

        <div className="space-y-2 text-xs sm:text-sm">
          {isTnd && (
            <p className={isLight ? "text-amber-700" : "text-amber-300/90"}>
              {t.tndBillingNote}
            </p>
          )}
          <p className={isLight ? "text-slate-600" : "text-slate-400"} data-testid="pricing-amounts-note">
            {COMMERCIAL_PREVIEW ? pp.pricing.netNote : t.amountsNote}
          </p>
        </div>

        <PricingAddOns language={language} isLight={isLight} />

        <section className="mt-6 space-y-4">
          <div className="grid gap-4 md:grid-cols-3 text-sm">
            <InfoCard title={t.info.contract.title} text={t.info.contract.text} />
            <InfoCard title={t.info.hardware.title} text={t.info.hardware.text} />
            <InfoCard title={t.info.nextSteps.title} text={t.info.nextSteps.text} />
          </div>

          <div
            className={`mt-4 flex flex-col sm:flex-row items-center justify-between gap-3 rounded-2xl border px-4 py-4 ${
              isLight ? "border-slate-200 bg-slate-50/80" : "border-slate-700/80 bg-slate-900/50"
            }`}
          >
            <div
              className={`text-xs sm:text-sm max-w-xl leading-relaxed ${
                isLight ? "text-slate-600" : "text-slate-300"
              }`}
            >
              <span className={`font-semibold ${isLight ? "text-[#0b0b0d]" : "text-slate-100"}`}>
                {t.cta.title}
              </span>{" "}
              {t.cta.description}
            </div>

            <div className="flex flex-wrap gap-3">
              <Link
                to="/register"
                className="inline-flex items-center justify-center rounded-full bg-orange-500 px-5 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm hover:bg-orange-600 transition-colors"
              >
                {t.cta.button}
              </Link>
            </div>
          </div>

          <p className={`text-[11px] leading-relaxed ${isLight ? "text-slate-500" : "text-slate-500"}`}>
            {t.footer}
          </p>
        </section>
      </section>
    </div>
  );
}

interface PlanCardProps {
  title: string;
  badge?: string | null;
  billing: BillingPeriod;
  plan: PaidPlanKey;
  displayCurrency: Currency;
  description: string;
  features: string[];
  highlight?: boolean;
}

function PlanCard({
  title,
  badge,
  billing,
  plan,
  displayCurrency,
  description,
  features,
  highlight,
}: PlanCardProps) {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const tp = translations[language].pricing;
  const pp = productPagesCopy(language);
  // CLOUD.01: one price presentation for website and Caisty Business (lib/pricingPresentation).
  const price = presentPlanPrice(plan, billing, displayCurrency, language);
  const suffix = price?.headlineUnit === "year" ? tp.priceYearlySuffix : tp.priceMonthlySuffix;
  const muted = isLight ? "text-slate-600" : "text-slate-300";

  return (
    <div
      className={[
        "rounded-3xl border p-6 flex flex-col justify-between",
        highlight
          ? isLight
            ? "border-orange-400/70 shadow-lg shadow-orange-500/10 bg-white ring-1 ring-orange-500/15"
            : "border-orange-500/50 shadow-lg shadow-orange-950/30 bg-slate-900/60"
          : isLight
            ? "border-slate-200 bg-slate-50/50"
            : "border-slate-700/80 bg-slate-900/40",
      ].join(" ")}
      data-testid={`pricing-plan-${plan}`}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className={`text-lg font-semibold ${isLight ? "text-[#0b0b0d]" : "text-slate-50"}`}>
              {title}
            </h2>
            <p className={`text-xs ${isLight ? "text-slate-600" : "text-slate-400"}`}>{description}</p>
          </div>
          {badge && (
            <span
              className={`inline-flex shrink-0 items-center rounded-full px-3 py-1 text-[11px] uppercase tracking-wide ${
                isLight ? "bg-orange-50 text-orange-800 border border-orange-200/80" : "bg-orange-500/15 text-orange-200 border border-orange-500/30"
              }`}
            >
              {badge}
            </span>
          )}
        </div>

        <div className="space-y-1">
          {price ? (
            <>
              <div
                className={`text-3xl font-semibold tracking-tight ${isLight ? "text-[#141416]" : "text-white"}`}
                data-testid={`pricing-headline-${plan}`}
              >
                {price.headline}
                <span className={`text-base font-medium align-baseline ${muted}`}>{suffix}</span>
              </div>
              {price.effectiveMonthly ? (
                <div className={`text-xs ${muted}`} data-testid="pricing-monthly-equivalent">
                  {pp.pricing.effectiveMonthly}
                </div>
              ) : null}
              {price.period === "yearly" && price.annualTotal ? (
                <div className={`text-sm font-medium ${isLight ? "text-slate-800" : "text-slate-100"}`} data-testid={`pricing-annual-total-${plan}`}>
                  {pp.pricing.billedAnnually.replace("{{amount}}", price.annualTotal)}
                </div>
              ) : (
                <div className={`text-xs ${muted}`}>{pp.pricing.billedMonthly}</div>
              )}
              {price.saving ? (
                <div className={`text-xs font-semibold ${isLight ? "text-[#bb350d]" : "text-[#ff9a70]"}`} data-testid={`pricing-saving-${plan}`}>
                  {ANNUAL_SAVINGS_NOTE[langKey(language)].replace("{{amount}}", price.saving)}
                </div>
              ) : null}
            </>
          ) : (
            <div className={`text-3xl font-semibold ${isLight ? "text-slate-500" : "text-slate-400"}`}>
              {tp.yearlyNotAvailableShort}
            </div>
          )}
          {price?.yearlyUnavailable ? (
            <div className={`text-[11px] font-medium ${isLight ? "text-amber-700" : "text-amber-300/90"}`}>
              {tp.yearlyNotAvailable}
            </div>
          ) : null}
          {price?.registers ? (
            <div className={`pt-1 text-xs font-semibold ${isLight ? "text-slate-700" : "text-slate-200"}`} data-testid={`pricing-registers-${plan}`}>
              {pp.pricing.registers(price.registers)}
            </div>
          ) : null}
        </div>

        <ul className={`mt-4 space-y-2 text-sm ${isLight ? "text-slate-800" : "text-slate-200"}`}>
          {features.map((f) => (
            <li key={f} className="flex items-start gap-2">
              <Check className="mt-[2px] h-4 w-4 shrink-0 text-orange-600" strokeWidth={3} aria-hidden />
              <span>{f}</span>
            </li>
          ))}
        </ul>
      </div>
      <Link
        to="/register"
        className={`mt-6 inline-flex w-full items-center justify-center rounded-full px-5 py-2.5 text-sm font-semibold transition ${
          highlight
            ? "bg-orange-600 text-white hover:bg-orange-700"
            : isLight
              ? "border border-slate-300 bg-white text-slate-900 hover:border-slate-400"
              : "border border-slate-600 bg-transparent text-slate-50 hover:border-slate-400"
        }`}
        data-testid={`pricing-cta-${plan}`}
        aria-label={`${uiCopy("planCta", language)} – ${title}`}
      >
        {uiCopy("planCta", language)}
      </Link>
    </div>
  );
}

function InfoCard({ title, text }: { title: string; text: string }) {
  const { theme } = useTheme();
  const isLight = theme === "light";
  return (
    <div
      className={`rounded-2xl border p-4 space-y-2 ${
        isLight ? "border-slate-200 bg-slate-50/60" : "border-slate-700/80 bg-slate-900/40"
      }`}
    >
      <div className={`text-sm font-medium ${isLight ? "text-[#0b0b0d]" : "text-slate-100"}`}>{title}</div>
      <p className={`text-xs leading-relaxed ${isLight ? "text-slate-600" : "text-slate-300"}`}>{text}</p>
    </div>
  );
}
