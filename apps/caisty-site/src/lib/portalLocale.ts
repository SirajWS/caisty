// Locale tags for dates/numbers in the customer portal (matches LanguageContext).
import { ensureLatinNumberingLocale } from "@caisty/business-currency";
import type { Language } from "./translations/types";

/**
 * Portal BCP-47 locale for Intl formatting.
 * I18N.1: always requests Latin digits (nu-latn), including Arabic UI.
 */
export function portalLocaleTag(language: Language): string {
  let base: string;
  switch (language) {
    case "de":
      base = "de-DE";
      break;
    case "fr":
      base = "fr-FR";
      break;
    case "ar":
      base = "ar-SA";
      break;
    default:
      base = "en-GB";
  }
  return ensureLatinNumberingLocale(base);
}
