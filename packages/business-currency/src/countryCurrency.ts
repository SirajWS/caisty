/**
 * CURRENCY.INTL.2 — ISO 3166-1 alpha-2 countries with ONE suggested ISO 4217 currency.
 *
 * The country only SUGGESTS a currency (one organization = one currency, chosen by the
 * customer). It never overrides an explicit valid choice, and country, language,
 * currency and timezone stay independent. Multi-currency countries carry one sensible
 * default (e.g. CH -> CHF, CU -> CUP, PA -> USD, ZW -> ZWG). Territories use the
 * currency of day-to-day trade. Antarctica and uninhabited territories fall back to
 * the sovereign's currency. Every suggested code must exist in ISO_4217_MINOR_UNITS
 * (enforced by countryCurrency.test.ts).
 */
import { ISO_4217_MINOR_UNITS, normalizeCurrencyCode } from "./catalog";

export const ISO_3166_COUNTRY_CURRENCY = {
  AD: "EUR", AE: "AED", AF: "AFN", AG: "XCD", AI: "XCD", AL: "ALL", AM: "AMD", AO: "AOA",
  AQ: "USD", AR: "ARS", AS: "USD", AT: "EUR", AU: "AUD", AW: "AWG", AX: "EUR", AZ: "AZN",
  BA: "BAM", BB: "BBD", BD: "BDT", BE: "EUR", BF: "XOF", BG: "EUR", BH: "BHD", BI: "BIF",
  BJ: "XOF", BL: "EUR", BM: "BMD", BN: "BND", BO: "BOB", BQ: "USD", BR: "BRL", BS: "BSD",
  BT: "BTN", BV: "NOK", BW: "BWP", BY: "BYN", BZ: "BZD", CA: "CAD", CC: "AUD", CD: "CDF",
  CF: "XAF", CG: "XAF", CH: "CHF", CI: "XOF", CK: "NZD", CL: "CLP", CM: "XAF", CN: "CNY",
  CO: "COP", CR: "CRC", CU: "CUP", CV: "CVE", CW: "XCG", CX: "AUD", CY: "EUR", CZ: "CZK",
  DE: "EUR", DJ: "DJF", DK: "DKK", DM: "XCD", DO: "DOP", DZ: "DZD", EC: "USD", EE: "EUR",
  EG: "EGP", EH: "MAD", ER: "ERN", ES: "EUR", ET: "ETB", FI: "EUR", FJ: "FJD", FK: "FKP",
  FM: "USD", FO: "DKK", FR: "EUR", GA: "XAF", GB: "GBP", GD: "XCD", GE: "GEL", GF: "EUR",
  GG: "GBP", GH: "GHS", GI: "GIP", GL: "DKK", GM: "GMD", GN: "GNF", GP: "EUR", GQ: "XAF",
  GR: "EUR", GS: "GBP", GT: "GTQ", GU: "USD", GW: "XOF", GY: "GYD", HK: "HKD", HM: "AUD",
  HN: "HNL", HR: "EUR", HT: "HTG", HU: "HUF", ID: "IDR", IE: "EUR", IL: "ILS", IM: "GBP",
  IN: "INR", IO: "USD", IQ: "IQD", IR: "IRR", IS: "ISK", IT: "EUR", JE: "GBP", JM: "JMD",
  JO: "JOD", JP: "JPY", KE: "KES", KG: "KGS", KH: "KHR", KI: "AUD", KM: "KMF", KN: "XCD",
  KP: "KPW", KR: "KRW", KW: "KWD", KY: "KYD", KZ: "KZT", LA: "LAK", LB: "LBP", LC: "XCD",
  LI: "CHF", LK: "LKR", LR: "LRD", LS: "LSL", LT: "EUR", LU: "EUR", LV: "EUR", LY: "LYD",
  MA: "MAD", MC: "EUR", MD: "MDL", ME: "EUR", MF: "EUR", MG: "MGA", MH: "USD", MK: "MKD",
  ML: "XOF", MM: "MMK", MN: "MNT", MO: "MOP", MP: "USD", MQ: "EUR", MR: "MRU", MS: "XCD",
  MT: "EUR", MU: "MUR", MV: "MVR", MW: "MWK", MX: "MXN", MY: "MYR", MZ: "MZN", NA: "NAD",
  NC: "XPF", NE: "XOF", NF: "AUD", NG: "NGN", NI: "NIO", NL: "EUR", NO: "NOK", NP: "NPR",
  NR: "AUD", NU: "NZD", NZ: "NZD", OM: "OMR", PA: "USD", PE: "PEN", PF: "XPF", PG: "PGK",
  PH: "PHP", PK: "PKR", PL: "PLN", PM: "EUR", PN: "NZD", PR: "USD", PS: "ILS", PT: "EUR",
  PW: "USD", PY: "PYG", QA: "QAR", RE: "EUR", RO: "RON", RS: "RSD", RU: "RUB", RW: "RWF",
  SA: "SAR", SB: "SBD", SC: "SCR", SD: "SDG", SE: "SEK", SG: "SGD", SH: "SHP", SI: "EUR",
  SJ: "NOK", SK: "EUR", SL: "SLE", SM: "EUR", SN: "XOF", SO: "SOS", SR: "SRD", SS: "SSP",
  ST: "STN", SV: "USD", SX: "XCG", SY: "SYP", SZ: "SZL", TC: "USD", TD: "XAF", TF: "EUR",
  TG: "XOF", TH: "THB", TJ: "TJS", TK: "NZD", TL: "USD", TM: "TMT", TN: "TND", TO: "TOP",
  TR: "TRY", TT: "TTD", TV: "AUD", TW: "TWD", TZ: "TZS", UA: "UAH", UG: "UGX", UM: "USD",
  US: "USD", UY: "UYU", UZ: "UZS", VA: "EUR", VC: "XCD", VE: "VES", VG: "USD", VI: "USD",
  VN: "VND", VU: "VUV", WF: "XPF", WS: "WST", XK: "EUR", YE: "YER", YT: "EUR", ZA: "ZAR",
  ZM: "ZMW", ZW: "ZWG",
} as const satisfies Record<string, keyof typeof ISO_4217_MINOR_UNITS>;

export type CountryCode = keyof typeof ISO_3166_COUNTRY_CURRENCY;

/** Every country code in the table (ISO 3166-1 alpha-2 plus XK, sorted). */
export const ISO_3166_COUNTRIES: readonly string[] = Object.freeze(
  Object.keys(ISO_3166_COUNTRY_CURRENCY).sort(),
);

/**
 * Suggested ISO 4217 currency for a country, or null for an unknown / empty code.
 * Suggestion only: callers must never use this to override an explicit valid choice.
 */
export function suggestCurrencyForCountry(
  country: string | null | undefined,
): keyof typeof ISO_4217_MINOR_UNITS | null {
  if (typeof country !== "string") return null;
  const code = country.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(ISO_3166_COUNTRY_CURRENCY, code)
    ? ISO_3166_COUNTRY_CURRENCY[code as CountryCode]
    : null;
}

/**
 * The currency to preselect: an explicit valid choice always wins; otherwise the
 * country's suggestion; otherwise null (the user must choose).
 */
export function resolveCurrencyChoice(
  explicit: string | null | undefined,
  country: string | null | undefined,
): string | null {
  const chosen = normalizeCurrencyCode(explicit ?? "");
  if (chosen && Object.prototype.hasOwnProperty.call(ISO_4217_MINOR_UNITS, chosen)) {
    return chosen;
  }
  return suggestCurrencyForCountry(country);
}

/**
 * Timezone SUGGESTION for countries that have exactly one IANA zone. Multi-zone
 * countries (US, CA, AU, BR, RU, CN-adjacent...) return null: the organization's
 * configured timezone is authoritative and nothing is derived silently.
 */
const SINGLE_ZONE_COUNTRIES: Record<string, string> = {
  AT: "Europe/Vienna", BE: "Europe/Brussels", CH: "Europe/Zurich", DE: "Europe/Berlin",
  DZ: "Africa/Algiers", FR: "Europe/Paris", GB: "Europe/London", IE: "Europe/Dublin",
  IT: "Europe/Rome", LY: "Africa/Tripoli", MA: "Africa/Casablanca", NL: "Europe/Amsterdam",
  TN: "Africa/Tunis", EG: "Africa/Cairo", SA: "Asia/Riyadh", AE: "Asia/Dubai",
  TR: "Europe/Istanbul", JP: "Asia/Tokyo", KR: "Asia/Seoul", IN: "Asia/Kolkata",
  PL: "Europe/Warsaw", SE: "Europe/Stockholm", DK: "Europe/Copenhagen", GR: "Europe/Athens",
};

export function suggestTimeZoneForCountry(country: string | null | undefined): string | null {
  if (typeof country !== "string") return null;
  return SINGLE_ZONE_COUNTRIES[country.trim().toUpperCase()] ?? null;
}
