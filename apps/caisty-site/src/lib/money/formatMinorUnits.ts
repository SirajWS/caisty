/**
 * Portal display helper for POS / reports amounts stored as ISO minor units.
 * Delegates to the shared business-currency catalog — no silent EUR or 2-decimal fallback.
 * I18N.1 Latin digits are enforced inside formatMinorUnits.
 */
export {
  containsNonLatinDigits,
  ensureLatinNumberingLocale,
  formatDateLatin,
  formatDateTimeLatin,
  formatMinorUnits,
  formatNumberLatin,
  formatTimeLatin,
  fromMinorUnits,
  getCurrencyMinorUnitFactor,
  getCurrencyPrecision,
  isSupportedBusinessCurrency,
  normalizeDigitsToLatin,
  pickOperationalPaymentCurrency,
  toMinorUnits,
  withLatinNumberingSystem,
} from "@caisty/business-currency";

export { getCurrencyPrecision as minorUnitExponent } from "@caisty/business-currency";
export { getCurrencyMinorUnitFactor as minorUnitDivisor } from "@caisty/business-currency";
