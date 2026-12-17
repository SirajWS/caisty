// apps/cloud-admin/src/theme/ThemeContext.tsx
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type Theme = "dark" | "light";

type ThemeContextValue = {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
};

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const THEME_STORAGE_KEY = "caisty.admin.theme";

function resolveInitialTheme(): Theme {
  if (typeof window === "undefined") return "dark";

  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === "dark" || stored === "light") {
    return stored;
  }

  if (window.matchMedia("(prefers-color-scheme: light)").matches) {
    return "light";
  }

  return "dark";
}

function applyThemeToDocument(theme: Theme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => {
    const initial = resolveInitialTheme();
    // Apply before first paint of children to avoid a dark FOUC in light mode
    applyThemeToDocument(initial);
    return initial;
  });

  useEffect(() => {
    // Existing mechanism: data-theme on <html> + admin-root--{theme} in AppShell
    applyThemeToDocument(theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
  };

  const toggleTheme = () => {
    setThemeState((prev) => (prev === "dark" ? "light" : "dark"));
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}

// Theme-Farben
export const themeColors = {
  dark: {
    bg: "#020617",
    bgSecondary: "#141416",
    bgTertiary: "#202022",
    border: "#252528",
    borderSecondary: "#3a3a3e",
    text: "#e5e7eb",
    textSecondary: "#9ca3af",
    textTertiary: "#6b6b70",
    accent: "#F26722",
    accentHover: "#D9581C",
    error: "#ef4444",
    errorBg: "rgba(239, 68, 68, 0.1)",
    success: "#22c55e",
    card: "rgba(15, 23, 42, 0.9)",
    input: "#141416",
    button: "#F26722",
    buttonHover: "#D9581C",
  },
  light: {
    bg: "#ffffff",
    bgSecondary: "#f7f7f8",
    bgTertiary: "#f4f4f5",
    border: "#e5e5e8",
    borderSecondary: "#d4d4d8",
    text: "#141416",
    textSecondary: "#52525b",
    textTertiary: "#6b6b70",
    accent: "#F26722",
    accentHover: "#D9581C",
    error: "#ef4444",
    errorBg: "rgba(239, 68, 68, 0.1)",
    success: "#22c55e",
    card: "rgba(255, 255, 255, 0.95)",
    input: "#ffffff",
    button: "#F26722",
    buttonHover: "#D9581C",
  },
};

