import type { Language } from "../types";
import { portalEn, type PortalTranslations } from "./en";
import { portalDe } from "./de";
import { portalFr } from "./fr";
import { portalAr } from "./ar";
import { buildPortalIntl } from "../intl";

export type { PortalTranslations };
export { portalEn, portalDe, portalFr, portalAr };

// I18N.INTL.1: it/es/pt are built from rows with English fallback (not natively reviewed).
export const portalIt = buildPortalIntl<PortalTranslations>("it");
export const portalEs = buildPortalIntl<PortalTranslations>("es");
export const portalPt = buildPortalIntl<PortalTranslations>("pt");

export const portal: Record<Language, PortalTranslations> = {
  en: portalEn,
  de: portalDe,
  fr: portalFr,
  ar: portalAr,
  it: portalIt,
  es: portalEs,
  pt: portalPt,
};
