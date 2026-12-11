import { expect, it } from "vitest";
import { BUSINESS_LANGUAGE_OPTIONS } from "../config/businessCountries";
import { languages, languageTag, personalLanguage } from "./translations/types";
import { getPortalTranslations, translations } from "./translations/index";

it("offers the same seven languages for a person and for a business", () => {
  const expected = ["ar", "de", "en", "es", "fr", "it", "pt-PT"];
  expect(languages.map(({ code }) => languageTag(code)).sort()).toEqual(expected);
  expect(BUSINESS_LANGUAGE_OPTIONS.map(({ code }) => code).sort()).toEqual(expected);
  for (const { code } of languages) {
    for (const { labelKey } of BUSINESS_LANGUAGE_OPTIONS) {
      expect(translations[code].portal.business.languages[labelKey]?.trim()).toBeTruthy();
    }
  }
  expect(translations.it.common.nav.product).toBe("Prodotti");
  expect(translations.es.common.nav.product).toBe("Productos");
  expect(translations.pt.common.nav.product).toBe("Produtos");
});

it("accepts existing Portuguese preferences and falls back for retired languages", () => {
  for (const tag of ["pt", "pt-PT", "pt_pt"]) expect(languageTag(personalLanguage(tag))).toBe("pt-PT");
  for (const tag of ["tr", "nl", "el"]) expect(personalLanguage(tag)).toBe("en");
  expect(personalLanguage("ar-TN")).toBe("ar");
  expect(getPortalTranslations("pt-PT").business.defaultLanguage).toBe("Idioma predefinido");
});
