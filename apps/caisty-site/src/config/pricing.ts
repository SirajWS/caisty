// Zentrale Pricing-Konfiguration für alle Währungen

export type Currency = "EUR" | "TND";

export const DEFAULT_BILLING_CURRENCY: Currency = "EUR";
export const SUPPORTED_DISPLAY_CURRENCIES: Currency[] = ["EUR", "TND"];
export const DISPLAY_CONVERSION = {
  EUR_TO_TND_FACTOR: 2.6,
};

export type PlanPriceEntry = {
  monthly?: number;
  yearly?: number;
};

export type PaidPlanKey = "starter" | "pro" | "business";

/** Prefer local currency; fall back to EUR when a Business price is missing. */
export function resolvePlanPrice(
  plan: PaidPlanKey,
  period: "monthly" | "yearly",
  currency: Currency,
): { amount: number; currency: Currency } | null {
  const local = PRICING[currency][plan][period];
  if (typeof local === "number" && Number.isFinite(local)) {
    return { amount: local, currency };
  }
  if (currency !== "EUR") {
    const eur = PRICING.EUR[plan][period];
    if (typeof eur === "number" && Number.isFinite(eur)) {
      return { amount: eur, currency: "EUR" };
    }
  }
  return null;
}

export function devicesLabelForPlan(
  plan: PaidPlanKey,
  unlimitedLabel: string,
  countedLabel: (count: number) => string,
): string {
  const max = MAX_DEVICES[plan];
  if (max === null) return unlimitedLabel;
  return countedLabel(max);
}

/**
 * UI.07 — founder-approved EUR conditions (2026-12-16). Backend (cloud-api
 * yearly 149/299/349) and Stripe prices are NOT aligned yet, so the
 * approved conditions are only presented when the build sets
 * VITE_PRICING_PREVIEW=1 (isolated design review). Normal builds keep the
 * backend-aligned values so no public offer differs from what checkout charges.
 * See docs: caisty-verify/UI-MASTER/CAISTY-COMMERCIAL-ALIGNMENT-CHECKLIST.md
 */
export const COMMERCIAL_PREVIEW = import.meta.env.VITE_PRICING_PREVIEW === "1";
export const APPROVED_EUR_PRICING = {
  starter: { monthly: 14.99, yearly: 119.88 },
  pro: { monthly: 24.99, yearly: 239.88 },
  business: { monthly: 34.99, yearly: 359.88 },
} as const;
export const APPROVED_TRIAL_DAYS = 60;
// QA-043 (FIX.03A): the 60-day trial is live (backend TRIAL_DAYS = 60); only
// the approved yearly prices stay behind COMMERCIAL_PREVIEW.
const LIVE_TRIAL_DAYS = 60;

export const PRICING: Record<
  Currency,
  {
    starter: { monthly: number; yearly: number };
    pro: { monthly: number; yearly: number };
    business: PlanPriceEntry;
    trial: { monthly: number; yearly: number };
  }
> = {
  EUR: {
    starter: {
      monthly: 14.99,
      yearly: COMMERCIAL_PREVIEW ? APPROVED_EUR_PRICING.starter.yearly : 149,
    },
    pro: {
      monthly: 24.99,
      yearly: COMMERCIAL_PREVIEW ? APPROVED_EUR_PRICING.pro.yearly : 299,
    },
    business: {
      monthly: 34.99,
      yearly: COMMERCIAL_PREVIEW ? APPROVED_EUR_PRICING.business.yearly : 349,
    },
    trial: {
      monthly: 0,
      yearly: 0,
    },
  },
  TND: {
    starter: {
      monthly: 29,
      yearly: 296,
    },
    pro: {
      monthly: 49,
      yearly: 500,
    },
    business: {
      // TND Business price not confirmed — UI falls back to EUR
    },
    trial: {
      monthly: 0,
      yearly: 0,
    },
  },
};

export const TRIAL_DAYS = COMMERCIAL_PREVIEW ? APPROVED_TRIAL_DAYS : LIVE_TRIAL_DAYS;

/** Positive integer = hard cap (mirrors cloud-api maxDevicesForPlan: Business = 5). null = unlimited (legacy only). */
export const MAX_DEVICES: Record<
  "trial" | "starter" | "pro" | "business",
  number | null
> = {
  starter: 1,
  pro: 3,
  trial: 1,
  business: 5,
};

export function isYearlyPlanAvailable(
  plan: "starter" | "pro" | "business",
  currency: Currency = "EUR",
): boolean {
  return resolvePlanPrice(plan, "yearly", currency) != null;
}

export const CURRENCY_SYMBOLS: Record<Currency, string> = {
  EUR: "€",
  TND: "TND",
};

export function formatPrice(amount: number, currency: Currency): string {
  const symbol = CURRENCY_SYMBOLS[currency];
  if (currency === "EUR") {
    return `${amount.toFixed(2)} ${symbol}`;
  }
  return `${amount} ${symbol}`;
}

type DisplayLanguage = "en" | "fr" | "de" | "ar" | "it" | "es" | "pt";

export function formatPlanDisplayAmount(
  amount: number,
  language: DisplayLanguage,
  period: "monthly" | "yearly",
): string {
  const wholeNumber = period === "yearly" && Number.isInteger(amount);
  if (wholeNumber) {
    return String(Math.round(amount));
  }
  const useComma = language === "de" || language === "fr" || language === "it" || language === "es" || language === "pt";
  const fixed = amount.toFixed(2);
  return useComma ? fixed.replace(".", ",") : fixed;
}

export function formatLandingPlanPriceLine(
  amount: number,
  currency: Currency,
  language: DisplayLanguage,
  period: "monthly" | "yearly",
  periodSuffix: string,
): string {
  const symbol = CURRENCY_SYMBOLS[currency];
  const formatted = formatPlanDisplayAmount(amount, language, period);
  if (currency === "TND") {
    return `${formatted} ${symbol}${periodSuffix}`;
  }
  return `${formatted} ${symbol}${periodSuffix}`;
}

/** Locale-aware currency text, e.g. de "119,88 €", en "€119.88", ar uses Arabic locale rules. */
export function formatCurrencyAmount(amount: number, currency: Currency, language: string): string {
  const locale =
    language === "de" ? "de-DE" : language === "fr" ? "fr-FR" : language === "ar" ? "ar-TN" :
    language === "it" ? "it-IT" : language === "es" ? "es-ES" : language === "pt" ? "pt-PT" : "en-IE";
  const digits = currency === "TND" ? 0 : 2;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: Number.isInteger(amount) ? 0 : digits,
      maximumFractionDigits: digits,
      numberingSystem: "latn",
    } as Intl.NumberFormatOptions).format(amount);
  } catch {
    return `${amount.toFixed(digits)} ${currency}`;
  }
}

/** Monthly equivalent of an annual price, rounded to cents. */
export function monthlyEquivalent(yearly: number): number {
  return Math.round((yearly / 12) * 100) / 100;
}

/**
 * UI.10 — annual saving per plan, derived from this config (12 × monthly − yearly),
 * rounded to cents. null when either price is missing or there is no saving.
 */
export function annualSavings(plan: PaidPlanKey, currency: Currency): number | null {
  const monthly = PRICING[currency][plan].monthly;
  const yearly = PRICING[currency][plan].yearly;
  if (typeof monthly !== "number" || typeof yearly !== "number") return null;
  const saving = Math.round((monthly * 12 - yearly) * 100) / 100;
  return saving > 0 ? saving : null;
}

/** The common saving when every paid plan saves exactly the same amount, else null. */
export function uniformAnnualSavings(currency: Currency): number | null {
  const values = (["starter", "pro", "business"] as const).map((p) => annualSavings(p, currency));
  if (values.some((v) => v === null)) return null;
  return values.every((v) => v === values[0]) ? values[0] : null;
}
