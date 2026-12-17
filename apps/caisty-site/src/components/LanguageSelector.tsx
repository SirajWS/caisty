// apps/caisty-site/src/components/LanguageSelector.tsx
// UI.09 — minimalist language selector matching the Caisty POS login:
// monochrome globe + current code (DE, EN, …), compact accessible dropdown.
import { useEffect, useId, useRef, useState } from "react";
import { Check, Globe } from "lucide-react";
import { useLanguage } from "../lib/LanguageContext";
import { languageTag, selectLanguageLabel } from "../lib/translations/types";
import { languages } from "../lib/translations/index";

export type LanguageSelectorVariant = "default" | "compact";

export default function LanguageSelector(_props: { variant?: LanguageSelectorVariant }) {
  const { language, setLanguage } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!isOpen) return undefined;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setIsOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    // Move focus into the menu for keyboard users.
    wrapRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const codeLabel = (code: string) => languageTag(code as never).toUpperCase().slice(0, 2);

  return (
    <div className="cs-lang" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="cs-ctl-btn cs-lang__btn"
        aria-label={selectLanguageLabel[language]}
        title={selectLanguageLabel[language]}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-controls={isOpen ? menuId : undefined}
        data-testid="site-language-selector"
      >
        <Globe className="cs-ctl-icon" strokeWidth={1.5} aria-hidden />
        <span className="cs-lang__code">{codeLabel(language)}</span>
      </button>
      {isOpen ? (
        <div id={menuId} role="listbox" aria-label={selectLanguageLabel[language]} className="cs-lang__menu">
          {languages.map((lang) => {
            const active = language === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                role="option"
                aria-selected={active}
                lang={lang.code}
                className={`cs-lang__option${active ? " is-active" : ""}`}
                onClick={() => {
                  setLanguage(lang.code);
                  setIsOpen(false);
                  buttonRef.current?.focus();
                }}
              >
                <span className="cs-lang__name">{lang.nativeName}</span>
                <span className="cs-lang__opt-code">{codeLabel(lang.code)}</span>
                {active ? <Check className="cs-lang__check" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
