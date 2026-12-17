import { Moon, Sun } from "lucide-react";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { uiCopy } from "../lib/uiCopy";

export type ThemeToggleVariant = "default" | "compact";

/**
 * UI.09 — icon-only theme switch, same treatment as the Caisty POS login:
 * monochrome sun/moon, transparent 44px target, localized accessible label.
 * `variant` is kept for API compatibility; both render identically.
 */
export default function ThemeToggle(_props: { variant?: ThemeToggleVariant }) {
  const { theme, toggle } = useTheme();
  const { language } = useLanguage();
  const isDark = theme === "dark";
  const label = uiCopy(isDark ? "themeToLight" : "themeToDark", language);
  return (
    <button type="button" onClick={toggle} className="cs-ctl-btn" aria-label={label} title={label} data-testid="site-theme-toggle">
      {isDark ? (
        <Sun className="cs-ctl-icon" strokeWidth={1.5} aria-hidden />
      ) : (
        <Moon className="cs-ctl-icon" strokeWidth={1.5} aria-hidden />
      )}
    </button>
  );
}
