// apps/cloud-admin/src/lib/format.ts
import {
  ensureLatinNumberingLocale,
  formatAdminDateTime,
  withLatinNumberingSystem,
} from "./latinDigits";

/** Datum/Zeit schön formatiert (oder "–", wenn nichts da ist). I18N.1 Latin digits. */
export function formatDateTime(value: string | null | undefined): string {
  return formatAdminDateTime(value, "de-DE", "–");
}

/** Optional: Geldformatierung. I18N.1 Latin digits. */
export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat(
    ensureLatinNumberingLocale("de-DE"),
    withLatinNumberingSystem({
      style: "currency",
      currency,
    }),
  ).format(cents / 100);
}
