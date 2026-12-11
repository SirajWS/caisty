// Type definitions für Übersetzungen
// Reihenfolge UI: English, Français, Deutsch, العربية

/** Languages with complete hand-written site copy (marketing + legal + portal). */
export type BaseLanguage = "en" | "fr" | "de" | "ar";

/**
 * I18N.INTL.1: it/es/pt cover the portal application UI and auth screens.
 * Marketing and legal copy fall back to English until natively reviewed.
 */
export type Language = BaseLanguage | "it" | "es" | "pt";

export const languages: { code: Language; name: string; nativeName: string }[] = [
  { code: "en", name: "English", nativeName: "English" },
  { code: "fr", name: "French", nativeName: "Français" },
  { code: "de", name: "German", nativeName: "Deutsch" },
  { code: "ar", name: "Arabic", nativeName: "العربية" },
  { code: "it", name: "Italian", nativeName: "Italiano" },
  { code: "es", name: "Spanish", nativeName: "Español" },
  { code: "pt", name: "Portuguese", nativeName: "Português (Portugal)" },
];

export function isLanguage(code: string): code is Language {
  return languages.some(language => language.code === code);
}

export function personalLanguage(value: string | null): Language {
  const base = value?.trim().toLowerCase().split(/[-_]/)[0];
  return base && isLanguage(base) ? base : "en";
}

export const selectLanguageLabel: Record<Language, string> = {
  en: "Select language", de: "Sprache auswählen", fr: "Choisir la langue", ar: "اختر اللغة",
  it: "Seleziona lingua", es: "Seleccionar idioma", pt: "Selecionar idioma",
};

export function languageTag(language: Language) {
  return language === "pt" ? "pt-PT" : language;
}

/**
 * Same keys as the English source object; every leaf string may be any `string` per locale.
 * Use with `typeof <englishConst>` so literals are not enforced on fr/de/ar.
 */
export type TranslationSchema<T> = T extends ReadonlyArray<infer U>
  ? U extends string
    ? string[]
    : U extends Record<PropertyKey, unknown>
      ? Array<TranslationSchema<U>>
      : string[]
  : T extends Record<PropertyKey, unknown>
    ? { [K in keyof T]: TranslationSchema<T[K]> }
    : string;

