/**
 * I18N.1 portal helpers — Latin digits for app-generated numbers/dates.
 * Prefer these over raw toLocaleString / Intl.NumberFormat in portal UI.
 */
export {
  containsNonLatinDigits,
  ensureLatinNumberingLocale,
  formatDateLatin,
  formatDateTimeLatin,
  formatNumberLatin,
  formatTimeLatin,
  normalizeDigitsToLatin,
  withLatinNumberingSystem,
} from "@caisty/business-currency";

import {
  formatDateLatin,
  formatDateTimeLatin,
  formatNumberLatin,
  formatTimeLatin,
} from "@caisty/business-currency";

export function formatPortalDateTime(
  value: string | Date | null | undefined,
  locale: string,
  dash = "—",
): string {
  if (value == null || value === "") return dash;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return dash;
  return formatDateTimeLatin(d, locale);
}

export function formatPortalDate(
  value: string | Date | null | undefined,
  locale: string,
  timezone?: string,
  dash = "—",
): string {
  if (value == null || value === "") return dash;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return dash;
  return formatDateLatin(
    d,
    locale,
    timezone
      ? { year: "numeric", month: "short", day: "numeric", timeZone: timezone }
      : undefined,
  );
}

export function formatPortalTime(
  value: string | Date | null | undefined,
  locale: string,
  timezone?: string,
  dash = "—",
): string {
  if (value == null || value === "") return dash;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return dash;
  return formatTimeLatin(
    d,
    locale,
    timezone
      ? { hour: "2-digit", minute: "2-digit", timeZone: timezone }
      : undefined,
  );
}

export function formatPortalNumber(
  value: number,
  locale: string,
  options?: Intl.NumberFormatOptions,
): string {
  return formatNumberLatin(value, locale, options);
}
