import { BUSINESS_CURRENCIES } from "@caisty/business-currency";
import {
  getCountryConfigByCode,
  getCountryConfigList,
  isCountryConfigLoaded,
  type CountryConfigPublic,
} from "../lib/countryConfigClient";

/** Supported business countries — order from country_config.sort_order. */
export function getBusinessCountryOptions(): readonly Pick<
  CountryConfigPublic,
  "code" | "currency"
>[] {
  if (!isCountryConfigLoaded()) {
    return LEGACY_BUSINESS_COUNTRY_OPTIONS;
  }
  return getCountryConfigList().map((c) => ({
    code: c.code,
    currency: c.currency,
  }));
}

/**
 * Legacy static list — used only until GET /country-config has loaded.
 * Values match migration 019_country_config.sql seed.
 */
const LEGACY_BUSINESS_COUNTRY_OPTIONS = [
  { code: "DE", currency: "EUR" },
  { code: "AT", currency: "EUR" },
  { code: "FR", currency: "EUR" },
  { code: "IT", currency: "EUR" },
  { code: "ES", currency: "EUR" },
  { code: "PT", currency: "EUR" },
  { code: "NL", currency: "EUR" },
  { code: "BE", currency: "EUR" },
  { code: "CH", currency: "CHF" },
  { code: "GB", currency: "GBP" },
  { code: "IE", currency: "EUR" },
  { code: "TN", currency: "TND" },
  { code: "MA", currency: "MAD" },
  { code: "DZ", currency: "DZD" },
  { code: "LY", currency: "LYD" },
  { code: "US", currency: "USD" },
  { code: "OTHER", currency: "EUR" },
] as const;

/** @deprecated Use getBusinessCountryOptions() after loadCountryConfig(). */
export const BUSINESS_COUNTRY_OPTIONS = LEGACY_BUSINESS_COUNTRY_OPTIONS;

export type BusinessCountryOptionCode =
  (typeof LEGACY_BUSINESS_COUNTRY_OPTIONS)[number]["code"];

/** CURRENCY.INTL.1 — every ISO 4217 currency from the shared catalogue. */
export const BUSINESS_CURRENCY_OPTIONS: readonly string[] = BUSINESS_CURRENCIES;

function currencyDisplayName(code: string): string {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "currency" }).of(code);
    return name && name !== code ? `${code} — ${name}` : code;
  } catch {
    return code;
  }
}

/**
 * Currency select options: the country's suggested currencies first, then every
 * other ISO 4217 currency. A stored code outside the catalogue is kept visible
 * so it is never silently replaced.
 */
export function businessCurrencyOptions(
  suggested: readonly string[],
  current?: string | null,
): { code: string; label: string }[] {
  const ordered: string[] = [];
  const push = (code: string | null | undefined) => {
    const c = (code ?? "").trim().toUpperCase();
    if (c && !ordered.includes(c)) ordered.push(c);
  };
  for (const code of suggested) push(code);
  push(current);
  for (const code of BUSINESS_CURRENCY_OPTIONS) push(code);
  return ordered.map((code) => ({ code, label: currencyDisplayName(code) }));
}

/** IANA timezones known to the browser; the stored value is always kept. */
export function businessTimeZoneOptions(current?: string | null): string[] {
  let zones: string[] = [];
  try {
    const fn = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] })
      .supportedValuesOf;
    zones = typeof fn === "function" ? [...fn("timeZone")] : [];
  } catch {
    zones = [];
  }
  if (!zones.includes("UTC")) zones.push("UTC");
  if (current && !zones.includes(current)) zones.unshift(current);
  return zones;
}

export const BUSINESS_LANGUAGE_OPTIONS = [
  { code: "en", labelKey: "en" as const },
  { code: "de", labelKey: "de" as const },
  { code: "fr", labelKey: "fr" as const },
  { code: "ar", labelKey: "ar" as const },
];

export {
  getPosLatestVersion,
  getPosReleaseConfig,
  getPosWebUrl,
  getPosWebUrlTarget,
  getPosWindowsDownloadUrl,
  getPortalEnvironmentLabel,
  isPosDownloadConfigured,
  isPosWebEnabled,
} from "./posConfig";
export type { PosReleaseConfig } from "./posConfig";

export function currenciesForCountry(code: string): readonly string[] {
  if (isCountryConfigLoaded()) {
    return getCountryConfigByCode(code).allowedCurrencies;
  }
  const opt = LEGACY_BUSINESS_COUNTRY_OPTIONS.find((c) => c.code === code);
  if (!opt) return BUSINESS_CURRENCY_OPTIONS;
  if (code === "CH") return ["CHF", "EUR"];
  return [opt.currency];
}
