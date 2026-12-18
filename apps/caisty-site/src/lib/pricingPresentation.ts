/**
 * CLOUD.01 — one presentation of plan prices for the website (/pricing, /caisty-pos)
 * and Caisty Business (Plans & Billing). Amounts always come from config/pricing.ts.
 *
 * - Monthly: headline = monthly price, "/ month".
 * - Yearly with the approved preview prices (COMMERCIAL_PREVIEW, EUR):
 *   headline = effective monthly price ("per month, billed annually"), plus the
 *   annual total and the saving versus 12 monthly payments.
 * - Yearly in normal builds (backend-aligned 149/299/349 EUR): headline = annual
 *   total "/ year"; no effective price or saving is shown (KI-02: live yearly
 *   prices are not aligned with the approved conditions).
 * - A plan without a yearly price falls back to its monthly price.
 */
import {
  COMMERCIAL_PREVIEW,
  MAX_DEVICES,
  annualSavings,
  formatCurrencyAmount,
  isYearlyPlanAvailable,
  monthlyEquivalent,
  resolvePlanPrice,
  type Currency,
  type PaidPlanKey,
} from "../config/pricing";

export type BillingPeriod = "monthly" | "yearly";

export type PlanPricePresentation = {
  plan: PaidPlanKey;
  /** Period actually shown (monthly when yearly is unavailable). */
  period: BillingPeriod;
  currency: Currency;
  /** Formatted headline amount (monthly price or effective monthly price). */
  headline: string;
  headlineUnit: "month" | "year";
  /** True when the headline is the effective monthly price of an annual plan. */
  effectiveMonthly: boolean;
  /** Formatted annual charge (yearly only). */
  annualTotal: string | null;
  /** Formatted saving versus 12 monthly payments (preview yearly only). */
  saving: string | null;
  /** Yearly requested but not available for this plan/currency. */
  yearlyUnavailable: boolean;
  /** Register allowance of the plan (Desktop + Web combined). */
  registers: number | null;
};

export function presentPlanPrice(
  plan: PaidPlanKey,
  requested: BillingPeriod,
  currency: Currency,
  language: string,
): PlanPricePresentation | null {
  const yearlyUnavailable = requested === "yearly" && !isYearlyPlanAvailable(plan, currency);
  const period: BillingPeriod = yearlyUnavailable ? "monthly" : requested;
  const resolved = resolvePlanPrice(plan, period, currency);
  if (!resolved) return null;
  const cur = resolved.currency;
  const fmt = (n: number) => formatCurrencyAmount(n, cur, language);
  const registers = MAX_DEVICES[plan];

  if (period === "yearly") {
    const previewYearly = COMMERCIAL_PREVIEW && cur === "EUR";
    if (previewYearly) {
      const saving = annualSavings(plan, cur);
      return {
        plan,
        period,
        currency: cur,
        headline: fmt(monthlyEquivalent(resolved.amount)),
        headlineUnit: "month",
        effectiveMonthly: true,
        annualTotal: fmt(resolved.amount),
        saving: saving === null ? null : fmt(saving),
        yearlyUnavailable,
        registers,
      };
    }
    return {
      plan,
      period,
      currency: cur,
      headline: fmt(resolved.amount),
      headlineUnit: "year",
      effectiveMonthly: false,
      annualTotal: fmt(resolved.amount),
      saving: null,
      yearlyUnavailable,
      registers,
    };
  }

  return {
    plan,
    period,
    currency: cur,
    headline: fmt(resolved.amount),
    headlineUnit: "month",
    effectiveMonthly: false,
    annualTotal: null,
    saving: null,
    yearlyUnavailable,
    registers,
  };
}

/** Prices are presented net (excl. VAT) only with the approved preview conditions. */
export function pricesPresentedNet(): boolean {
  return COMMERCIAL_PREVIEW;
}
