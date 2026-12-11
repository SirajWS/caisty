// apps/caisty-site/src/components/LanguageSelector.tsx
import { useState, useRef, useEffect } from "react";
import { ChevronDown, Globe } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { useTheme } from "../lib/theme";
import { languageTag, selectLanguageLabel } from "../lib/translations/types";
import { languages } from "../lib/translations/index";

export type LanguageSelectorVariant = "default" | "compact";

export default function LanguageSelector({
  variant = "default",
}: {
  variant?: LanguageSelectorVariant;
}) {
  const { language, setLanguage } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const currentLang = languages.find((l) => l.code === language);
  const codeLabel = languageTag(language).toUpperCase();

  if (variant === "compact") {
    const trigger = isLight
      ? "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100"
      : "inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-transparent px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10";

    return (
      <div className="relative" ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className={trigger}
          aria-label={selectLanguageLabel[language]}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
        >
          <Globe className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          <span className="font-semibold tabular-nums">{codeLabel}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 opacity-60 transition-transform ${isOpen ? "rotate-180" : ""}`}
            strokeWidth={2}
            aria-hidden
          />
        </button>

        {isOpen && (
          <div
            className={`absolute mt-2 w-48 rounded-lg border shadow-xl z-50 overflow-hidden ${
              language === "ar" ? "start-0" : "end-0"
            } ${
              isLight
                ? "border-slate-300 bg-white"
                : "border-slate-700 bg-slate-900"
            }`}
          >
            {languages.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => {
                  setLanguage(lang.code);
                  setIsOpen(false);
                }}
                className={`w-full text-start px-4 py-2.5 text-sm transition-colors ${
                  language === lang.code
                    ? isLight
                      ? "bg-emerald-50 text-emerald-600"
                      : "bg-emerald-500/10 text-emerald-300"
                    : isLight
                      ? "text-slate-700 hover:bg-slate-50"
                      : "text-slate-300 hover:bg-slate-800"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">{lang.nativeName}</span>
                  <span
                    className={`text-xs ${
                      isLight ? "text-slate-500" : "text-slate-500"
                    }`}
                  >
                    {lang.name}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-colors text-sm ${
          isLight
            ? "border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
            : "border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300"
        }`}
        aria-label={selectLanguageLabel[language]}
        aria-expanded={isOpen}
      >
        <svg
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M3 5h12M9 3v2m1.048 9.5A18.022 18.022 0 016.412 9m6.088 9h7M11 21l5-10 5 10M12.751 5C11.783 10.77 8.07 15.61 3 18.129"
          />
        </svg>
        <span className="font-medium">{currentLang?.nativeName || language.toUpperCase()}</span>
        <svg
          className={`w-4 h-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M19 9l-7 7-7-7"
          />
        </svg>
      </button>

      {isOpen && (
        <div
          className={`absolute mt-2 w-48 rounded-lg border shadow-xl z-50 overflow-hidden ${
            language === "ar" ? "start-0" : "end-0"
          } ${
            isLight
              ? "border-slate-300 bg-white"
              : "border-slate-700 bg-slate-900"
          }`}
        >
          {languages.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                setLanguage(lang.code);
                setIsOpen(false);
              }}
              className={`w-full text-start px-4 py-2.5 text-sm transition-colors ${
                language === lang.code
                  ? isLight
                    ? "bg-emerald-50 text-emerald-600"
                    : "bg-emerald-500/10 text-emerald-300"
                  : isLight
                    ? "text-slate-700 hover:bg-slate-50"
                    : "text-slate-300 hover:bg-slate-800"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium">{lang.nativeName}</span>
                <span
                  className={`text-xs ${
                    isLight ? "text-slate-500" : "text-slate-500"
                  }`}
                >
                  {lang.name}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
