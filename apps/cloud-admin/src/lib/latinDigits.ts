/**
 * I18N.1 — Admin always renders application-generated numbers with Latin digits.
 * Local copy (cloud-admin does not depend on @caisty/business-currency).
 */

export const LATIN_NUMBERING_SYSTEM = "latn" as const;

const ARABIC_INDIC_RE = /[٠-٩۰-۹]/u;

export function ensureLatinNumberingLocale(locale: string | null | undefined): string {
  const raw = String(locale || "en-GB").trim() || "en-GB";
  const withoutNu = raw.replace(/-u-nu-[a-z0-9]+/gi, "");
  if (/-u-/i.test(withoutNu)) {
    return `${withoutNu}-nu-latn`;
  }
  return `${withoutNu}-u-nu-latn`;
}

export function withLatinNumberingSystem<const T extends Record<string, unknown>>(
  options?: T,
): T & { numberingSystem: "latn" } {
  return {
    ...(options || ({} as T)),
    numberingSystem: LATIN_NUMBERING_SYSTEM,
  };
}

export function containsNonLatinDigits(value: string): boolean {
  return ARABIC_INDIC_RE.test(String(value ?? ""));
}

export function formatAdminDateTime(
  value: string | Date | null | undefined,
  locale = "en-GB",
  empty = "–",
): string {
  if (value == null || value === "") return empty;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return empty;
  return d.toLocaleString(
    ensureLatinNumberingLocale(locale),
    withLatinNumberingSystem({}),
  );
}
