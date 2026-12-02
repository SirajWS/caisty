import {
  ensureLatinNumberingLocale,
  withLatinNumberingSystem,
} from "./latinDigits";

/** German EUR formatting: 1.234,56 € — I18N.1 Latin digits. */
export function formatMoneyDE(cents: number, currency = "EUR"): string {
  const value = cents / 100;
  return new Intl.NumberFormat(
    ensureLatinNumberingLocale("de-DE"),
    withLatinNumberingSystem({
      style: "currency",
      currency,
    }),
  ).format(value);
}

export function formatPercentDE(value: number): string {
  return new Intl.NumberFormat(
    ensureLatinNumberingLocale("de-DE"),
    withLatinNumberingSystem({
      style: "percent",
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
  ).format(value / 100);
}
