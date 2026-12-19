// CLOUD.01 — commercial presentation: shared price presentation (live vs. preview),
// register seats, Caisty Vision / Fiscal Pack (Coming Soon, nothing to buy),
// official-release-only downloads and copy parity across en/de/fr/ar.
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { deriveRegisterSeats } from "./billing/registerSeats";
import { __productPagesForTest, productPagesCopy } from "./translations/productPages";
import { VisionDiscoveryCard } from "../components/billing/VisionDiscoveryCard";
import { portalAr, portalDe, portalEn, portalFr } from "./translations/portal";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** Intl formats with no-break spaces; compare with plain spaces. */
const plain = (v: string | null) => (v === null ? null : v.replace(/[\u00a0\u202f]/g, " "));

async function loadPresentation(preview: boolean) {
  vi.resetModules();
  vi.stubEnv("VITE_PRICING_PREVIEW", preview ? "1" : "");
  return import("./pricingPresentation");
}

describe("presentPlanPrice", () => {
  it("live build: monthly prices and backend-aligned yearly totals, no effective price or saving", async () => {
    const { presentPlanPrice } = await loadPresentation(false);
    const monthly = presentPlanPrice("starter", "monthly", "EUR", "de")!;
    expect(plain(monthly.headline)).toBe("14,99 €");
    expect(monthly.headlineUnit).toBe("month");
    expect(monthly.registers).toBe(1);

    const yearly = presentPlanPrice("pro", "yearly", "EUR", "en")!;
    expect(plain(yearly.headline)).toBe("€299");
    expect(yearly.headlineUnit).toBe("year");
    expect(yearly.effectiveMonthly).toBe(false);
    expect(yearly.saving).toBeNull();
    expect(presentPlanPrice("business", "monthly", "EUR", "en")!.registers).toBe(5);
  });

  it("preview build: effective monthly price, annual total and saving for every plan", async () => {
    const { presentPlanPrice } = await loadPresentation(true);
    const expected = {
      starter: ["9,99 €", "119,88 €", 1],
      pro: ["19,99 €", "239,88 €", 3],
      business: ["29,99 €", "359,88 €", 5],
    } as const;
    for (const plan of ["starter", "pro", "business"] as const) {
      const p = presentPlanPrice(plan, "yearly", "EUR", "de")!;
      expect(p.effectiveMonthly).toBe(true);
      expect(plain(p.headline)).toBe(expected[plan][0]);
      expect(plain(p.annualTotal)).toBe(expected[plan][1]);
      expect(p.registers).toBe(expected[plan][2]);
      expect(plain(p.saving)).toBe("60 €");
    }
    expect(plain(presentPlanPrice("pro", "monthly", "EUR", "en")!.headline)).toBe("€24.99");
  });

  it("falls back to the monthly price when a yearly price is missing (TND Business → EUR)", async () => {
    const { presentPlanPrice } = await loadPresentation(false);
    const p = presentPlanPrice("business", "yearly", "TND", "fr")!;
    expect(p).not.toBeNull();
    expect(p.currency).toBe("EUR");
  });
});

describe("deriveRegisterSeats", () => {
  const base = {
    plan: "pro",
    maxDevices: 3,
    unlimitedDevices: false,
    usedSeats: 2,
    activeCount: 2,
    blockedCount: 0,
    pendingCount: 1,
    rejectedCount: 0,
    releasedCount: 0,
    remainingSeats: 1,
    overLimit: false,
  };
  it("uses the Cloud summary: used, max, available", () => {
    expect(deriveRegisterSeats(base)).toEqual({ state: "limited", used: 2, max: 3, available: 1, percent: 67, overLimit: false });
  });
  it("reports full and over-limit plans", () => {
    const full = deriveRegisterSeats({ ...base, usedSeats: 4, overLimit: true });
    expect(full).toMatchObject({ state: "limited", available: 0, overLimit: true, percent: 100 });
  });
  it("no plan and missing data", () => {
    expect(deriveRegisterSeats({ ...base, plan: null })).toEqual({ state: "no_plan", used: 2 });
    expect(deriveRegisterSeats(null)).toEqual({ state: "error" });
  });
});

describe("Caisty Vision discovery card (Plans & Billing)", () => {
  it("is Coming Soon with a Learn More link to the product page and nothing to buy", () => {
    const c = portalEn.billing.center;
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <VisionDiscoveryCard title={c.visionTitle} body={c.visionBody} badge={c.addonComingSoon} learnMore={c.visionLearnMore} />
      </MemoryRouter>,
    );
    expect(html).toContain("Caisty Vision");
    expect(html).toContain("Coming soon");
    expect(html).toContain('href="/caisty-vision"');
    expect(html).not.toMatch(/<button|<input|<select/);
    const text = html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/[€$]|\d+[.,]\d{2}/);
  });
});

describe("official POS release only", () => {
  it("without VITE_POS_WINDOWS_URL no installer is offered (no legacy /downloads link)", async () => {
    vi.stubEnv("VITE_POS_WINDOWS_URL", "");
    const { getPosReleaseConfig } = await import("../config/posConfig");
    const release = getPosReleaseConfig();
    expect(release.installer.available).toBe(false);
    expect(release.installer.downloadUrl).toBe("");
  });
  it("an explicit official URL is available", async () => {
    vi.stubEnv("VITE_POS_WINDOWS_URL", "https://downloads.example.test/Caisty.PoS_0.4.0_x64-setup.exe");
    const { getPosReleaseConfig } = await import("../config/posConfig");
    expect(getPosReleaseConfig().installer.available).toBe(true);
  });
});

function shape(value: unknown): unknown {
  if (typeof value === "function") return "fn";
  if (typeof value === "string") return "s";
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, shape(v)]));
  }
  return typeof value;
}

describe("CLOUD.01 copy", () => {
  it("en/de/fr/ar product page copy has identical structure", () => {
    const en = shape(__productPagesForTest.en);
    for (const lang of ["de", "fr", "ar"] as const) {
      expect(shape(__productPagesForTest[lang])).toEqual(en);
    }
  });

  it("it/es/pt fall back to English", () => {
    expect(productPagesCopy("it")).toBe(__productPagesForTest.en);
  });

  it("Vision and Fiscal Pack copy publishes no price", () => {
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const c = __productPagesForTest[lang];
      const text = JSON.stringify([c.vision, c.overview.fiscalBody, c.products.vision]);
      expect(text).not.toMatch(/[€$]|\d+[.,]\d{2}|EUR/);
    }
  });

  it("Caisty Web copy (CLOUD.01B) presents an available product without unverified claims", () => {
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const w = __productPagesForTest[lang].web;
      const text = JSON.stringify([w.title, w.subtitle, w.scope, w.sharedPoints, w.accessSteps]);
      expect(text).not.toMatch(/PWA|offline|tablet|smartphone|cash drawer|Kassenlade|tiroir|درج/i);
    }
  });

  it("brand names stay untranslated in every locale", () => {
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const text = JSON.stringify(__productPagesForTest[lang]);
      for (const brand of ["Caisty POS Desktop", "Caisty Web", "Caisty Business", "Caisty Vision"]) {
        expect(text).toContain(brand);
      }
    }
  });

  it("portal billing keys exist in en/de/fr/ar and Fiscal Pack makes no compliance claim", () => {
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      const c = t.billing.center;
      for (const key of ["seatsTitle", "seatsUsed", "visionTitle", "visionLearnMore", "previewCheckoutDisabled", "netNote"] as const) {
        expect(c[key].length).toBeGreaterThan(0);
      }
      expect(c.fiscalPackTitle).toBe("Fiscal Pack Germany");
      expect(c.fiscalPackDescription.toLowerCase()).not.toMatch(/certified|zertifiziert|certifiée|معتمد/);
      expect(JSON.stringify([c.proFeatures, c.businessFeatures]).toLowerCase()).not.toMatch(/priority|priorisiert|prioritaire|أولوية|unlimited/);
    }
  });
});
