// apps/caisty-site/src/lib/LanguageContext.tsx
import React, { createContext, useContext, useState, useEffect } from "react";
import type { Language } from "./translations/types";
import { personalLanguage, languageTag } from "./translations/types";

const TN_HOST = "tn.caisty.com";

function readInitialLanguage(): Language {
  if (typeof window === "undefined") {
    return "en";
  }
  const saved = localStorage.getItem("caisty.language");
  return personalLanguage(saved ?? (window.location.hostname === TN_HOST ? "fr" : navigator.language));
}

const LanguageContext = createContext<{
  language: Language;
  setLanguage: (lang: Language) => void;
}>({
  language: "en",
  setLanguage: () => {},
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<Language>(readInitialLanguage);

  const setLanguage = (lang: Language) => {
    const next = personalLanguage(lang);
    setLanguageState(next);
    localStorage.setItem("caisty.language", languageTag(next));
  };

  useEffect(() => {
    document.documentElement.lang = languageTag(language);
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  }, [language]);

  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}

