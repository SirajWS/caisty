import {
  BUSINESS_CURRENCIES,
  ISO_3166_COUNTRIES,
  suggestCurrencyForCountry,
} from "@caisty/business-currency";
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

/** True for a valid ISO country without a country_config row (generic International Edition). */
export function isGenericIsoCountry(code: string | null | undefined): boolean {
  const upper = (code ?? "").trim().toUpperCase();
  if (!upper || upper === "OTHER") return false;
  const listed = getBusinessCountryOptions().some((c) => c.code === upper);
  return !listed && ISO_3166_COUNTRIES.includes(upper);
}

function isoCountryName(code: string, language: string): string {
  try {
    const name = new Intl.DisplayNames([language], { type: "region" }).of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

export type CountryPickerOption = { code: string; label: string; generic: boolean };

/**
 * COUNTRY.PICKER.1 — every supported ISO country is selectable. Countries with a
 * country_config row keep their order and translated label first; every other ISO
 * country follows alphabetically (Intl.DisplayNames in the UI language), then "OTHER".
 * `current` (a stored code) is always kept visible.
 */
export function buildCountryPickerOptions(
  language: string,
  listedLabel: (code: string) => string,
  current?: string | null,
): { listed: CountryPickerOption[]; others: CountryPickerOption[]; generic: CountryPickerOption[] } {
  const base = getBusinessCountryOptions();
  const listed: CountryPickerOption[] = [];
  let other: CountryPickerOption | null = null;
  for (const item of base) {
    const opt = { code: item.code, label: listedLabel(item.code), generic: false };
    if (item.code === "OTHER") other = opt;
    else listed.push(opt);
  }
  const taken = new Set(base.map((c) => c.code));
  const cur = (current ?? "").trim().toUpperCase();
  const codes = [...ISO_3166_COUNTRIES];
  if (cur && cur !== "OTHER" && !taken.has(cur) && !codes.includes(cur)) codes.push(cur);
  const generic = codes
    .filter((code) => !taken.has(code))
    .map((code) => ({ code, label: isoCountryName(code, language), generic: true }))
    .sort((a, b) => a.label.localeCompare(b.label, language));
  return { listed, others: other ? [other] : [], generic };
}

export function currenciesForCountry(code: string): readonly string[] {
  // Unlisted ISO country: the shared ISO table suggests (first), any ISO 4217 currency stays allowed.
  if (isGenericIsoCountry(code)) {
    const suggested = suggestCurrencyForCountry(code);
    return suggested
      ? [suggested, ...BUSINESS_CURRENCY_OPTIONS.filter((c) => c !== suggested)]
      : BUSINESS_CURRENCY_OPTIONS;
  }
  if (isCountryConfigLoaded()) {
    return getCountryConfigByCode(code).allowedCurrencies;
  }
  const opt = LEGACY_BUSINESS_COUNTRY_OPTIONS.find((c) => c.code === code);
  if (!opt) return BUSINESS_CURRENCY_OPTIONS;
  if (code === "CH") return ["CHF", "EUR"];
  return [opt.currency];
}
