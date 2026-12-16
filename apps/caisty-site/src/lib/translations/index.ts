// Hauptdatei für alle Übersetzungen - führt alle Module zusammen
import type { Language, BaseLanguage, TranslationSchema } from "./types";
import { buildAuthIntl } from "./intl";
import { siteNavigation } from "./intl/siteNavigation";
import { personalLanguage } from "./types";
import type { CommonTranslations } from "./common";
import type { LandingCopy } from "./landing";
import type { PricingTranslations } from "./pricing";
import type { AuthTranslations } from "./auth";
import type { PortalTranslations } from "./portal";
import type { CompanyCopy } from "./company";
import type { ContactCopy } from "./contact";
import type { WorkTrackPageCopy } from "./worktrackPage";
import type { LegalDocumentCopy } from "./legal/shared/types";
import type { TermsCopy } from "./legal/terms";
import { common } from "./common";
import { landing } from "./landing";
import { pricing } from "./pricing";
import { auth } from "./auth";
import { portal } from "./portal";
import { company } from "./company";
import { contact } from "./contact";
import { worktrackPage } from "./worktrackPage";
import { terms } from "./legal/terms";
import { privacy } from "./legal/privacy";
import { cookie } from "./legal/cookie";
import { eula } from "./legal/eula";
import { dpa } from "./legal/dpa";
import { imprint } from "./legal/imprint";
import { subprocessors } from "./legal/subprocessors";
import { COMMERCIAL_PREVIEW } from "../../config/pricing";
import { withCommercialPreview } from "../commercialPreview";

// Exportiere Types und Languages
export type { Language, TranslationSchema };
export { languages } from "./types";

// Kombiniere alle Übersetzungen
const baseTranslations: Record<
  BaseLanguage,
  {
    common: CommonTranslations;
    landing: LandingCopy;
    pricing: PricingTranslations;
    auth: AuthTranslations;
    portal: PortalTranslations;
    company: CompanyCopy;
    contact: ContactCopy;
    worktrackPage: WorkTrackPageCopy;
    legal: {
      terms: TermsCopy;
      privacy: LegalDocumentCopy;
      cookie: LegalDocumentCopy;
      eula: LegalDocumentCopy;
      dpa: LegalDocumentCopy;
      imprint: LegalDocumentCopy;
      subprocessors: LegalDocumentCopy;
    };
  }
> = {
  de: {
    common: common.de,
    landing: landing.de,
    pricing: pricing.de,
    auth: auth.de,
    portal: portal.de,
    company: company.de,
    contact: contact.de,
    worktrackPage: worktrackPage.de,
    legal: {
      terms: terms.de,
      privacy: privacy.de,
      cookie: cookie.de,
      eula: eula.de,
      dpa: dpa.de,
      imprint: imprint.de,
      subprocessors: subprocessors.de,
    },
  },
  en: {
    common: common.en,
    landing: landing.en,
    pricing: pricing.en,
    auth: auth.en,
    portal: portal.en,
    company: company.en,
    contact: contact.en,
    worktrackPage: worktrackPage.en,
    legal: {
      terms: terms.en,
      privacy: privacy.en,
      cookie: cookie.en,
      eula: eula.en,
      dpa: dpa.en,
      imprint: imprint.en,
      subprocessors: subprocessors.en,
    },
  },
  fr: {
    common: common.fr,
    landing: landing.fr,
    pricing: pricing.fr,
    auth: auth.fr,
    portal: portal.fr,
    company: company.fr,
    contact: contact.fr,
    worktrackPage: worktrackPage.fr,
    legal: {
      terms: terms.fr,
      privacy: privacy.fr,
      cookie: cookie.fr,
      eula: eula.fr,
      dpa: dpa.fr,
      imprint: imprint.fr,
      subprocessors: subprocessors.fr,
    },
  },
  ar: {
    common: common.ar,
    landing: landing.ar,
    pricing: pricing.ar,
    auth: auth.ar,
    portal: portal.ar,
    company: company.ar,
    contact: contact.ar,
    worktrackPage: worktrackPage.ar,
    legal: {
      terms: terms.ar,
      privacy: privacy.ar,
      cookie: cookie.ar,
      eula: eula.ar,
      dpa: dpa.ar,
      imprint: imprint.ar,
      subprocessors: subprocessors.ar,
    },
  },
};

type SiteTranslations = (typeof baseTranslations)["en"];

/**
 * I18N.INTL.1: it/es/pt. Portal UI and auth are translated (English fallback per missing key);
 * marketing, company, contact and legal copy fall back to English until reviewed by native speakers/legal.
 */
function intlSite(lang: "it" | "es" | "pt"): SiteTranslations {
  return {
    ...baseTranslations.en,
    common: { ...baseTranslations.en.common, ...siteNavigation[lang] },
    auth: buildAuthIntl<AuthTranslations>(lang),
    portal: portal[lang],
  };
}

const rawTranslations: Record<Language, SiteTranslations> = {
  ...baseTranslations,
  it: intlSite("it"),
  es: intlSite("es"),
  pt: intlSite("pt"),
};

/** UI.07 — approved trial length in marketing copy, only in VITE_PRICING_PREVIEW builds. */
export const translations: Record<Language, SiteTranslations> = COMMERCIAL_PREVIEW
  ? (Object.fromEntries(
      Object.entries(rawTranslations).map(([lang, copy]) => [
        lang,
        { ...copy, landing: withCommercialPreview(copy.landing), pricing: withCommercialPreview(copy.pricing) },
      ]),
    ) as Record<Language, SiteTranslations>)
  : rawTranslations;

/** Portal copy; falls back to English if `language` is unknown or `portal` is missing (stale cache / HMR). */
export function getPortalTranslations(language: string): PortalTranslations {
  const lang = personalLanguage(language);
  return translations[lang]?.portal ?? translations.en.portal;
}

// Helper-Funktion für verschachtelte Keys (z.B. "landing.hero.title")
export function getTranslation(lang: Language, key: string): string {
  const keys = key.split(".");
  let value: any = translations[lang];
  for (const k of keys) {
    value = value?.[k];
  }
  return value ?? key;
}

