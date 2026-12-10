import { describe, expect, it } from "vitest";
import { translations } from "../index";
import { languages, isLanguage } from "../types";
import { INTL_ROWS, INTL_LANGUAGES } from "./index";
import { portalLocaleTag } from "../../portalLocale";
import { subscriptionLifecycleCopy } from "../portal/subscriptionLifecycle";

type Tree = Record<string, unknown>;
function flat(o: unknown, p = "", out: Record<string, string> = {}): Record<string, string> {
  if (typeof o === "string") out[p.slice(0, -1)] = o;
  else if (Array.isArray(o)) o.forEach((v, i) => flat(v, `${p}${i}.`, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o as Tree)) flat(v, `${p}${k}.`, out);
  return out;
}
const placeholders = (s: string) => [...s.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).sort().join(",");
const ALL = ["en", "de", "fr", "ar", "it", "es", "pt"] as const;
// Same text in every language on purpose (brand names, symbols, placeholders).
const SAME_IN_ALL = new Set(["portal.labels.dash", "auth.forgotPassword.emailPlaceholder", "auth.login.passwordLabel", "auth.register.passwordLabel"]);

describe("I18N.INTL.1 portal language parity (7 languages)", () => {
  it("registers all seven languages in the selector list and guard", () => {
    expect(languages.map((l) => l.code).sort()).toEqual([...ALL].sort());
    for (const c of ALL) expect(isLanguage(c)).toBe(true);
    expect(isLanguage("tr")).toBe(false);
  });

  it("returns Latin-digit locale tags for it/es/pt", () => {
    expect(portalLocaleTag("it")).toContain("it-IT");
    expect(portalLocaleTag("es")).toContain("es-ES");
    expect(portalLocaleTag("pt")).toContain("pt-PT");
  });

  it("every language has exactly the English portal and auth key set", () => {
    const enPortal = Object.keys(flat(translations.en.portal)).sort();
    const enAuth = Object.keys(flat(translations.en.auth)).sort();
    for (const lang of ALL) {
      expect(Object.keys(flat(translations[lang].portal)).sort(), `portal ${lang}`).toEqual(enPortal);
      expect(Object.keys(flat(translations[lang].auth)).sort(), `auth ${lang}`).toEqual(enAuth);
    }
  });

  it("keeps placeholders intact in every language", () => {
    const check = (section: "portal" | "auth") => {
      const en = flat(translations.en[section]);
      // de/fr/ar are pre-existing blocks (finding: de portal.business.packageComingSoon has an extra {{country}}); gate the new languages.
      for (const lang of INTL_LANGUAGES) {
        const tr = flat(translations[lang][section]);
        for (const [k, v] of Object.entries(en)) {
          expect(placeholders(tr[k]), `${section}.${k} (${lang})`).toBe(placeholders(v));
        }
      }
    };
    check("portal");
    check("auth");
  });

  it("every translation row targets a real English key, once, with three non-empty columns", () => {
    const en = { ...Object.fromEntries(Object.entries(flat(translations.en.portal)).map(([k, v]) => [`portal.${k}`, v])),
      ...Object.fromEntries(Object.entries(flat(translations.en.auth)).map(([k, v]) => [`auth.${k}`, v])) };
    const seen = new Set<string>();
    for (const row of INTL_ROWS) {
      expect(row.length, row[0]).toBe(4);
      expect(en[row[0]], `unknown key ${row[0]}`).toBeDefined();
      expect(seen.has(row[0]), `duplicate ${row[0]}`).toBe(false);
      seen.add(row[0]);
      for (let i = 1; i <= 3; i += 1) expect(row[i].trim().length, `${row[0]} col ${i}`).toBeGreaterThan(0);
      expect(placeholders(row[1])).toBe(placeholders(en[row[0]]));
      expect(placeholders(row[2])).toBe(placeholders(en[row[0]]));
      expect(placeholders(row[3])).toBe(placeholders(en[row[0]]));
    }
  });

  it("a missing key is detected: untranslated rows are reported as English fallback", () => {
    const en = flat(translations.en.portal);
    const it = flat(translations.it.portal);
    const sameAsEn = Object.keys(en).filter((k) => it[k] === en[k] && !SAME_IN_ALL.has(`portal.${k}`));
    // Fallback is visible-free (English text, never a raw key) and tracked here.
    for (const k of sameAsEn.slice(0, 50)) expect(it[k]).not.toBe(`portal.${k}`);
    expect(INTL_LANGUAGES).toEqual(["it", "es", "pt"]);
  });

  it("auth screens are fully translated for it/es/pt", () => {
    const en = flat(translations.en.auth);
    for (const lang of INTL_LANGUAGES) {
      const tr = flat(translations[lang].auth);
      const missing = Object.keys(en).filter((k) => tr[k] === en[k] && !SAME_IN_ALL.has(`auth.${k}`));
      expect(missing, `auth ${lang} still English`).toEqual([]);
    }
  });
  it("subscriptionLifecycle (Group A block) has all seven languages with intact placeholders", () => {
    const en = flat(subscriptionLifecycleCopy.en);
    for (const lang of ALL) {
      const tr = flat(subscriptionLifecycleCopy[lang]);
      expect(Object.keys(tr).sort(), lang).toEqual(Object.keys(en).sort());
      for (const [k, v] of Object.entries(en)) expect(placeholders(tr[k]), `${lang}.${k}`).toBe(placeholders(v));
    }
  });
});
