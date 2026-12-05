import type { PortalTranslations } from "../translations/portal";

/** BUSINESS.PROFILE.FIX.1 — translated messages for business profile API codes. */
export function businessSaveErrorMessage(
  err: unknown,
  b: PortalTranslations["business"],
): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  switch (code) {
    case "country_locked":
      return b.errorCountryLocked;
    case "currency_locked":
      return b.errorCurrencyLocked;
    case "invalid_currency":
      return b.errorInvalidCurrency;
    case "invalid_country":
      return b.errorInvalidCountry;
    default:
      return null;
  }
}
