/**
 * UI.07 — presentation of the founder-approved commercial conditions
 * (60-day Core trial, annual plans saving €60). Active ONLY when
 * COMMERCIAL_PREVIEW is set (VITE_PRICING_PREVIEW=1); otherwise every helper is
 * a no-op so public builds stay aligned with backend/Stripe conditions.
 */
import { COMMERCIAL_PREVIEW, APPROVED_TRIAL_DAYS } from "../config/pricing";

type Lang = "de" | "en" | "fr" | "ar" | "it" | "es" | "pt";

/** UI.10: {{amount}} is computed from config/pricing (uniformAnnualSavings), never hard-coded. */
export const ANNUAL_SAVE_LABEL: Record<Lang, string> = {
  de: "Jährlich — {{amount}} sparen",
  en: "Annually — Save {{amount}}",
  fr: "Annuel — {{amount}} d’économie",
  ar: "سنويًا — وفّر {{amount}}",
  it: "Annuale — risparmi {{amount}}",
  es: "Anual — ahorra {{amount}}",
  pt: "Anual — poupe {{amount}}",
};

export const MONTHLY_EQUIVALENT_LABEL: Record<Lang, string> = {
  de: "entspricht {{amount}} / Monat",
  en: "equals {{amount}} / month",
  fr: "soit {{amount}} / mois",
  ar: "ما يعادل {{amount}} شهريًا",
  it: "pari a {{amount}} / mese",
  es: "equivale a {{amount}} / mes",
  pt: "equivale a {{amount}} / mês",
};

/** UI.10: per-plan saving, {{amount}} from annualSavings(plan, currency). */
export const ANNUAL_SAVINGS_NOTE: Record<Lang, string> = {
  de: "{{amount}} günstiger als 12 Monatszahlungen",
  en: "{{amount}} less than 12 monthly payments",
  fr: "{{amount}} de moins que 12 paiements mensuels",
  ar: "أقل بـ {{amount}} من 12 دفعة شهرية",
  it: "{{amount}} in meno di 12 pagamenti mensili",
  es: "{{amount}} menos que 12 pagos mensuales",
  pt: "menos {{amount}} do que 12 pagamentos mensais",
};

/** Annual-toggle label with the computed common saving, or null when plans differ / no saving. */
export function annualSaveLabel(language: string, savingFormatted: string | null): string | null {
  if (!COMMERCIAL_PREVIEW || !savingFormatted) return null;
  return ANNUAL_SAVE_LABEL[langKey(language)].replace("{{amount}}", savingFormatted);
}

export function langKey(language: string): Lang {
  return (["de", "en", "fr", "ar", "it", "es", "pt"] as const).includes(language as Lang)
    ? (language as Lang)
    : "en";
}

/** "30" before a day word (Tage/day/jours/يوم/giorni/días/dias) → approved trial days. */
const TRIAL_DAYS_PATTERN =
  /(^|[^\d])30(?=[\s \-‑]*(Tage|Tagen|day|days|jours|jour|giorni|días|dias|يوم))/g;

function mapStrings<T>(value: T): T {
  if (typeof value === "string") {
    return value.replace(TRIAL_DAYS_PATTERN, `$1${APPROVED_TRIAL_DAYS}`) as unknown as T;
  }
  if (Array.isArray(value)) return value.map(mapStrings) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = mapStrings(v);
    return out as T;
  }
  return value;
}

/** Marketing copy (landing / pricing) with the approved trial length; identity when not previewing. */
export function withCommercialPreview<T>(copy: T): T {
  return COMMERCIAL_PREVIEW ? mapStrings(copy) : copy;
}

export const __test = { mapStrings };
