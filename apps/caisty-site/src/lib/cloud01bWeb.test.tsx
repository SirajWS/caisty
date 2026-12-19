// CLOUD.01B — Caisty Web is an existing licensed product: website always presents it
// as available; Caisty Business launches it only from a validated, credential-free URL
// and otherwise shows "not configured" (never "coming soon").
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPosReleaseConfig, validatePosWebLaunchUrl, type PosReleaseConfig } from "../config/posConfig";
import { productCatalog } from "../config/products";
import { WEB_ACCESS_PATH } from "../config/marketingRoutes";
import { PosMainActions } from "../components/posHub/PosMainActions";
import { PosHubActionPanel } from "../components/posHub/PosHubPanels";
import CaistyWebPage from "../routes/CaistyWebPage";
import { ThemeProvider } from "./theme";
import { __productPagesForTest } from "./translations/productPages";
import { portalAr, portalDe, portalEn, portalFr } from "./translations/portal";

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) => readFileSync(join(here, "..", rel), "utf8");

afterEach(() => {
  vi.unstubAllEnvs();
});

function webConfig(enabled: string, url: string) {
  vi.stubEnv("VITE_POS_WEB_ENABLED", enabled);
  vi.stubEnv("VITE_POS_WEB_URL", url);
  return getPosReleaseConfig().web;
}

describe("Caisty Web launch configuration", () => {
  it("enabled + isolated QA URL → available, exact destination", () => {
    const web = webConfig("true", "http://127.0.0.1:5274/pos");
    expect(web).toEqual({ enabled: true, url: "http://127.0.0.1:5274/pos", state: "available" });
  });

  it("enabled + production URL stays as configured (no rewriting)", () => {
    expect(webConfig("true", "https://pos.caisty.com").url).toBe("https://pos.caisty.com/");
  });

  it("disabled flag → disabled, no URL", () => {
    expect(webConfig("false", "http://127.0.0.1:5274/pos")).toEqual({ enabled: false, url: null, state: "disabled" });
    expect(webConfig("", "")).toMatchObject({ state: "disabled", url: null });
  });

  it("missing URL never falls back to a production address", () => {
    const web = webConfig("true", "");
    expect(web).toEqual({ enabled: false, url: null, state: "missing_url" });
    expect(JSON.stringify(getPosReleaseConfig())).not.toContain("pos.caisty.com");
  });

  it.each([
    ["not a url"],
    ["javascript:alert(1)"],
    ["ftp://127.0.0.1/pos"],
    ["http://pos.example.com/pos"],
    ["https://user:secret@pos.caisty.com"],
    ["https://pos.caisty.com/?token=abc"],
    ["https://pos.caisty.com/?licenseKey=CAISTY-1"],
    ["https://pos.caisty.com/#access_token=abc"],
    ["http://127.0.0.1:5274/pos?portalSession=1"],
  ])("invalid or credential-carrying URL %s is rejected", (url) => {
    expect(validatePosWebLaunchUrl(url)).toBeNull();
    expect(webConfig("true", url)).toMatchObject({ enabled: false, url: null, state: "invalid_url" });
  });

  it("accepts plain local and https URLs", () => {
    expect(validatePosWebLaunchUrl("http://localhost:5177/pos")).toBe("http://localhost:5177/pos");
    expect(validatePosWebLaunchUrl("https://pos.caisty.com/pos?lang=de")).toBe("https://pos.caisty.com/pos?lang=de");
  });
});

function release(web: PosReleaseConfig["web"]): PosReleaseConfig {
  return {
    latestVersion: "0.3.8",
    releaseDate: null,
    releaseNotesUrl: null,
    releaseNotesSummary: null,
    installer: { platform: "Windows x64", fileName: "x.exe", downloadUrl: "", sizeBytes: null, sha256: null, available: false },
    web,
    desktop: { protocol: "caisty", openUrl: "caisty://open" },
  };
}

describe("Caisty Business launch (PosMainActions / PosHubActionPanel)", () => {
  const available = release({ enabled: true, url: "http://127.0.0.1:5274/pos", state: "available" });
  const notConfigured = release({ enabled: false, url: null, state: "disabled" });

  it("available: active link to the configured URL in a new tab, no credentials", () => {
    for (const p of [portalEn.pos, portalDe.pos]) {
      const html = renderToStaticMarkup(<PosMainActions release={available} p={p} />);
      expect(html).toContain('href="http://127.0.0.1:5274/pos"');
      expect(html).toContain('target="_blank"');
      expect(html).toContain("noopener");
      expect(html).toContain(p.webCardButton);
      expect(html).not.toMatch(/token|licen[cs]eKey|Bearer/i);
    }
  });

  it("not configured: disabled state, never 'coming soon'", () => {
    for (const p of [portalEn.pos, portalDe.pos, portalFr.pos, portalAr.pos]) {
      for (const html of [
        renderToStaticMarkup(<PosMainActions release={notConfigured} p={p} />),
        renderToStaticMarkup(<PosHubActionPanel release={notConfigured} p={p} isLight />),
      ]) {
        expect(html).toContain(p.webNotConfigured);
        expect(html).not.toContain(p.statusComingSoon);
        expect(html).not.toContain("5274");
      }
    }
  });
});

describe("website presents Caisty Web as available", () => {
  it("catalog: Web available, Vision still coming soon", () => {
    const byId = Object.fromEntries(productCatalog().map((p) => [p.id, p.availability]));
    expect(byId).toEqual({ posDesktop: "available", web: "available", business: "available", vision: "soon" });
  });

  it("/caisty-web renders Available and opens Caisty Business, never the register URL", () => {
    vi.stubEnv("VITE_POS_WEB_ENABLED", "true");
    vi.stubEnv("VITE_POS_WEB_URL", "http://127.0.0.1:5274/pos");
    const html = renderToStaticMarkup(
      <ThemeProvider>
        <MemoryRouter>
          <CaistyWebPage />
        </MemoryRouter>
      </ThemeProvider>,
    );
    expect(html).toContain('data-testid="web-status-badge"');
    expect(html).toContain("pp-status--available");
    expect(html).toContain(`href="${WEB_ACCESS_PATH}"`);
    expect(html).not.toContain("5274");
    expect(html).not.toMatch(/In preparation|Coming soon|does not promise/i);
  });

  it("navigation, footer and homepage no longer mark Caisty Web as preparing", () => {
    for (const file of ["layouts/SiteLayout.tsx", "config/products.ts", "routes/CompanyPage.tsx", "routes/CaistyWebPage.tsx"]) {
      expect(src(file)).not.toMatch(/preparing|isCaistyWebLaunched/);
    }
    expect(src("layouts/SiteLayout.tsx")).toContain("webSoon: false");
  });

  it("pricing and product copy contain no coming-soon wording for Caisty Web (en/de/fr/ar)", () => {
    const soon = /coming soon|demnächst|bientôt|قريب|in preparation|in vorbereitung|en préparation|قيد التحضير/i;
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const c = __productPagesForTest[lang];
      const webLines = [
        ...c.pricing.included.filter((l) => l.includes("Caisty Web")),
        JSON.stringify(c.web),
        JSON.stringify(c.products.web),
      ];
      for (const line of webLines) expect(line).not.toMatch(soon);
    }
  });

  it("Business Web strings are complete and free of 'soon' wording in en/de/fr/ar", () => {
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      const p = t.pos;
      for (const v of [p.openWebPos, p.openWebPosDesc, p.webCardDesc, p.webNotConfigured, p.webNotConfiguredDesc]) {
        expect(v.length).toBeGreaterThan(0);
        expect(v).not.toMatch(/soon|demnächst|bientôt|قريب|\{\{url\}\}/i);
      }
    }
  });
});
