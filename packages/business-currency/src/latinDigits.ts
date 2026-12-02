/**
 * I18N.1 — Caisty always renders application-generated numbers with Latin digits
 * (0123456789), including Arabic UI locales. Language/RTL are unchanged.
 */

export const LATIN_NUMBERING_SYSTEM = "latn" as const;

/** Arabic-Indic digits (U+0660–U+0669). */
const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
/** Extended Arabic-Indic / Persian digits (U+06F0–U+06F9). */
const EASTERN_ARABIC_INDIC = "۰۱۲۳۴۵۶۷۸۹";

const ARABIC_INDIC_RE = /[٠-٩۰-۹]/u;

/**
 * Ensure a BCP 47 locale tag requests Latin digits via Unicode extension.
 * Preserves language/region; does not switch Arabic text to English.
 */
export function ensureLatinNumberingLocale(locale: string | null | undefined): string {
  const raw = String(locale || "en-GB").trim() || "en-GB";
  // Strip any existing -u-nu-* then append latn.
  const withoutNu = raw.replace(/-u-nu-[a-z0-9]+/gi, "");
  if (/-u-/i.test(withoutNu)) {
    // Another unicode extension already present — append nu via options instead.
    return `${withoutNu}-nu-latn`.replace(/-u-nu-latn/i, "-u-nu-latn");
  }
  return `${withoutNu}-u-nu-latn`;
}

/** Intl options fragment forcing Latin digits. */
export function latinNumberingSystemOption(): { numberingSystem: "latn" } {
  return { numberingSystem: LATIN_NUMBERING_SYSTEM };
}

export function withLatinNumberingSystem(
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormatOptions;
export function withLatinNumberingSystem(
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormatOptions;
export function withLatinNumberingSystem(
  options?: Intl.NumberFormatOptions | Intl.DateTimeFormatOptions,
): Intl.NumberFormatOptions | Intl.DateTimeFormatOptions {
  return {
    ...(options || {}),
    numberingSystem: LATIN_NUMBERING_SYSTEM,
  };
}

export function containsNonLatinDigits(value: string): boolean {
  return ARABIC_INDIC_RE.test(String(value ?? ""));
}

/**
 * Normalize Arabic-Indic / Eastern digits to Latin for parsing user input.
 * Does not invent values; leaves other characters intact.
 */
export function normalizeDigitsToLatin(value: string): string {
  let out = String(value ?? "");
  for (let i = 0; i < 10; i += 1) {
    out = out.split(ARABIC_INDIC[i]!).join(String(i));
    out = out.split(EASTERN_ARABIC_INDIC[i]!).join(String(i));
  }
  return out;
}

export function formatNumberLatin(
  value: number,
  locale: string,
  options?: Intl.NumberFormatOptions,
): string {
  return new Intl.NumberFormat(
    ensureLatinNumberingLocale(locale),
    withLatinNumberingSystem(options || {}),
  ).format(value);
}

export function formatDateTimeLatin(
  value: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return value.toLocaleString(
    ensureLatinNumberingLocale(locale),
    withLatinNumberingSystem(options || {}),
  );
}

export function formatDateLatin(
  value: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return value.toLocaleDateString(
    ensureLatinNumberingLocale(locale),
    withLatinNumberingSystem(options || {}),
  );
}

export function formatTimeLatin(
  value: Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  return value.toLocaleTimeString(
    ensureLatinNumberingLocale(locale),
    withLatinNumberingSystem(options || {}),
  );
}
