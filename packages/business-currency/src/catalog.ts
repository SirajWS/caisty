/**
 * CURRENCY.INTL.1 — authoritative ISO 4217 catalogue (Core 1.0 International Edition).
 * Active currency codes with their minor-unit exponent (ISO 4217 List One).
 * Precious metals, SDR, bond units and testing codes (exponent "N.A.") are excluded.
 * The POS keeps a verbatim copy in Caisty-Pos/src/lib/businessCurrency.js that
 * is checked against this table by a parity test; edit this table first.
 * A currency not listed here is rejected explicitly: there is no default exponent.
 */
export const ISO_4217_MINOR_UNITS = {
  // 0 decimals
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0,
  RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  // 3 decimals
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  // 4 decimals (accounting units)
  CLF: 4, UYW: 4,
  // 2 decimals
  AED: 2, AFN: 2, ALL: 2, AMD: 2, AOA: 2, ARS: 2, AUD: 2, AWG: 2, AZN: 2,
  BAM: 2, BBD: 2, BDT: 2, BMD: 2, BND: 2, BOB: 2, BOV: 2, BRL: 2, BSD: 2,
  BTN: 2, BWP: 2, BYN: 2, BZD: 2, CAD: 2, CDF: 2, CHE: 2, CHF: 2, CHW: 2,
  CNY: 2, COP: 2, COU: 2, CRC: 2, CUP: 2, CVE: 2, CZK: 2, DKK: 2, DOP: 2,
  DZD: 2, EGP: 2, ERN: 2, ETB: 2, EUR: 2, FJD: 2, FKP: 2, GBP: 2, GEL: 2,
  GHS: 2, GIP: 2, GMD: 2, GTQ: 2, GYD: 2, HKD: 2, HNL: 2, HTG: 2, HUF: 2,
  IDR: 2, ILS: 2, INR: 2, IRR: 2, JMD: 2, KES: 2, KGS: 2, KHR: 2, KPW: 2,
  KYD: 2, KZT: 2, LAK: 2, LBP: 2, LKR: 2, LRD: 2, LSL: 2, MAD: 2, MDL: 2,
  MGA: 2, MKD: 2, MMK: 2, MNT: 2, MOP: 2, MRU: 2, MUR: 2, MVR: 2, MWK: 2,
  MXN: 2, MXV: 2, MYR: 2, MZN: 2, NAD: 2, NGN: 2, NIO: 2, NOK: 2, NPR: 2,
  NZD: 2, PAB: 2, PEN: 2, PGK: 2, PHP: 2, PKR: 2, PLN: 2, QAR: 2, RON: 2,
  RSD: 2, RUB: 2, SAR: 2, SBD: 2, SCR: 2, SDG: 2, SEK: 2, SGD: 2, SHP: 2,
  SLE: 2, SOS: 2, SRD: 2, SSP: 2, STN: 2, SVC: 2, SYP: 2, SZL: 2, THB: 2,
  TJS: 2, TMT: 2, TOP: 2, TRY: 2, TTD: 2, TWD: 2, TZS: 2, UAH: 2, USD: 2,
  USN: 2, UYU: 2, UZS: 2, VED: 2, VES: 2, WST: 2, XCD: 2, XCG: 2, YER: 2,
  ZAR: 2, ZMW: 2, ZWG: 2,
} as const satisfies Record<string, 0 | 2 | 3 | 4>;

export type BusinessCurrencyCode = keyof typeof ISO_4217_MINOR_UNITS;

/** Every supported operational currency, sorted by code. */
export const BUSINESS_CURRENCIES = Object.freeze(
  (Object.keys(ISO_4217_MINOR_UNITS) as BusinessCurrencyCode[]).sort(),
);

/** ISO 4217 minor-unit exponents, keyed by currency code. */
export const BUSINESS_CURRENCY_PRECISION: Readonly<Record<BusinessCurrencyCode, number>> =
  ISO_4217_MINOR_UNITS;

/** PostgreSQL `integer` inclusive maximum used by POS money columns. */
export const POS_MONEY_INT32_MAX = 2_147_483_647;
export const POS_MONEY_INT32_MIN = -2_147_483_648;

export function isPosMoneyInteger(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= POS_MONEY_INT32_MIN &&
    value <= POS_MONEY_INT32_MAX
  );
}

export function normalizeCurrencyCode(
  value: string | null | undefined,
): string {
  return (value ?? "").trim().toUpperCase();
}

export function isSupportedBusinessCurrency(
  value: string | null | undefined,
): value is BusinessCurrencyCode {
  const code = normalizeCurrencyCode(value);
  return Object.prototype.hasOwnProperty.call(ISO_4217_MINOR_UNITS, code);
}

export function getCurrencyPrecision(
  value: string | null | undefined,
): number | null {
  const code = normalizeCurrencyCode(value);
  if (!isSupportedBusinessCurrency(code)) return null;
  return BUSINESS_CURRENCY_PRECISION[code];
}

export function getCurrencyMinorUnitFactor(
  value: string | null | undefined,
): number | null {
  const precision = getCurrencyPrecision(value);
  if (precision == null) return null;
  return 10 ** precision;
}

export function resolvePeriodCurrencies(
  codes: Array<string | null | undefined>,
): { mixedCurrency: boolean; currency: string | null } {
  const unique: string[] = [];
  for (const raw of codes) {
    const code = normalizeCurrencyCode(raw);
    if (!code) continue;
    if (!unique.includes(code)) unique.push(code);
  }
  if (unique.length === 0) return { mixedCurrency: false, currency: null };
  if (unique.length === 1) {
    return { mixedCurrency: false, currency: unique[0] ?? null };
  }
  return { mixedCurrency: true, currency: null };
}

/** Recorded currency may join active-currency totals only when both codes are known and equal. */
export function matchesActiveBusinessCurrency(
  recorded: string | null | undefined,
  active: string | null | undefined,
): boolean {
  const recordedCode = normalizeCurrencyCode(recorded);
  const activeCode = normalizeCurrencyCode(active);
  if (!recordedCode || !activeCode) return false;
  if (!isSupportedBusinessCurrency(recordedCode)) return false;
  if (!isSupportedBusinessCurrency(activeCode)) return false;
  return recordedCode === activeCode;
}

export type SaleFinancialInclusion = {
  included: boolean;
  inconsistent: boolean;
  recordedCurrencies: string[];
};

/**
 * A sale joins active-currency money totals only when every provided source
 * (receipt, order, payment) is a supported code equal to the active currency.
 * Missing, unknown, or conflicting codes are excluded and flagged.
 */
export function evaluateSaleFinancialInclusion(input: {
  activeCurrency: string | null | undefined;
  sources: Array<{ currency: string | null | undefined }>;
}): SaleFinancialInclusion {
  const active = normalizeCurrencyCode(input.activeCurrency);
  const recordedCurrencies: string[] = [];
  let inconsistent = false;

  if (!isSupportedBusinessCurrency(active) || input.sources.length === 0) {
    for (const source of input.sources) {
      const code = normalizeCurrencyCode(source.currency);
      if (code) recordedCurrencies.push(code);
      else inconsistent = true;
    }
    return { included: false, inconsistent: true, recordedCurrencies };
  }

  for (const source of input.sources) {
    const code = normalizeCurrencyCode(source.currency);
    if (!code) {
      inconsistent = true;
      continue;
    }
    recordedCurrencies.push(code);
    if (!isSupportedBusinessCurrency(code)) inconsistent = true;
  }

  const unique = [...new Set(recordedCurrencies)];
  if (unique.length > 1) inconsistent = true;

  const included =
    !inconsistent &&
    unique.length === 1 &&
    matchesActiveBusinessCurrency(unique[0], active);

  return { included, inconsistent, recordedCurrencies };
}

/**
 * Empty operational payment summaries use the business/period currency.
 * Non-zero historical rows keep the currency recorded on those rows.
 */
export function pickOperationalPaymentCurrency(input: {
  recordedCurrency?: string | null;
  fallbackCurrency?: string | null;
  hasRecordedAmounts: boolean;
}): string {
  const recorded = normalizeCurrencyCode(input.recordedCurrency);
  const fallback = normalizeCurrencyCode(input.fallbackCurrency);
  if (input.hasRecordedAmounts) {
    return recorded || fallback;
  }
  if (isSupportedBusinessCurrency(fallback)) return fallback;
  if (isSupportedBusinessCurrency(recorded)) return recorded;
  return fallback || recorded;
}
