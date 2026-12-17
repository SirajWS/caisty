// FISCAL.WORDING.1 — neutral fiscal wording, authoritative config for receipt panels.
import { describe, expect, it } from "vitest";
import { portalEn } from "../translations/portal/en";
import { portalDe } from "../translations/portal/de";
import { portalFr } from "../translations/portal/fr";
import { portalAr } from "../translations/portal/ar";
import { presentFiscalStatus, resolveFiscalPresentationState } from "./fiscalStatusPresentation";
import { fiscalConfigFromBusiness, UNAVAILABLE_FISCAL_CONFIG } from "./useOrgFiscalConfig";
import { deriveBusinessState } from "../business/deriveBusinessState";
import { formatProviderLabel } from "../caistyTerminology";

const LANGS = { en: portalEn, de: portalDe, fr: portalFr, ar: portalAr } as const;

// Real QA organization configurations (staging, 2026-12-09).
const TUNISIA = { fiscalRequired: false, fiscalStatus: "not_required", providerType: "none", fiscalProvider: "none" };
const GERMANY = { fiscalRequired: true, fiscalStatus: "pending_setup", providerType: "api_service", fiscalProvider: "fiskaly" };
// F-06 — Germany after migration 060 (no provider, required later, not blocking).
const GERMANY_CORE1 = { fiscalRequired: true, fiscalStatus: "required_coming_soon", providerType: "none", fiscalProvider: "none" };
const ACTIVE = { fiscalRequired: true, fiscalStatus: "active", providerType: "api_service", fiscalProvider: "fiskaly" };

describe("receipt panel fiscal state from the organization configuration", () => {
  it("distinguishes standard receipts, active and unavailable (F-06: Germany pending → standard)", () => {
    expect(resolveFiscalPresentationState(fiscalConfigFromBusiness(TUNISIA as never))).toBe("non_fiscal");
    expect(resolveFiscalPresentationState(fiscalConfigFromBusiness(GERMANY as never))).toBe("non_fiscal");
    expect(resolveFiscalPresentationState(fiscalConfigFromBusiness(GERMANY_CORE1 as never))).toBe("non_fiscal");
    expect(resolveFiscalPresentationState(fiscalConfigFromBusiness(ACTIVE as never))).toBe("active");
    expect(resolveFiscalPresentationState(UNAVAILABLE_FISCAL_CONFIG)).toBe("unavailable");
    expect(resolveFiscalPresentationState(fiscalConfigFromBusiness(null))).toBe("unavailable");
  });

  it("F-06: Germany in Core 1.0 shows the neutral standard-receipt wording, never pending or not signed", () => {
    for (const t of Object.values(LANGS)) {
      for (const config of [fiscalConfigFromBusiness(GERMANY as never), fiscalConfigFromBusiness(GERMANY_CORE1 as never)]) {
        const p = presentFiscalStatus({ config, storedStatus: "pending", labels: t.fiscalStatus });
        expect(p.label).toBe(t.fiscalStatus.nonFiscal);
        expect(p.label).not.toBe(t.fiscalStatus.setupPending);
      }
    }
    expect(portalEn.fiscalStatus.nonFiscal.toLowerCase()).not.toContain("not fiscally signed");
  });

  it("an unavailable configuration never gets the standard-receipt wording", () => {
    for (const t of Object.values(LANGS)) {
      const p = presentFiscalStatus({ config: UNAVAILABLE_FISCAL_CONFIG, storedStatus: "pending", labels: t.fiscalStatus });
      expect(p.label).not.toBe(t.fiscalStatus.nonFiscal);
    }
  });

  it("a real stored signature result is still shown while the configuration is unavailable", () => {
    const p = presentFiscalStatus({ config: UNAVAILABLE_FISCAL_CONFIG, storedStatus: "signed", labels: portalEn.fiscalStatus });
    expect(p.label).toBe("Signed");
    expect(p.showsStoredStatus).toBe(true);
  });
});

describe("no wording claims fiscalization is not required", () => {
  const NOT_REQUIRED = /not required|nicht erforderlich|non requis|غير مطلوب|no fiscal pack required|kein fiskal-paket erforderlich/i;
  it.each(Object.entries(LANGS))("%s", (_lng, t) => {
    const texts = [
      t.fiscalStatus.nonFiscal,
      t.fiscalStatus.nonFiscalNote,
      t.business.statusFiscal.not_required,
      t.pos.statusNotRequired,
      t.business.providerNone,
      t.business.fiscalExplainerGeneric,
      t.business.fiscalExplainerNoCountry,
      t.fiscal.standardReceiptsMessage,
      t.fiscal.activeMessage,
      t.fiscal.autoSetupMessage,
      t.fiscal.countryNote,
    ];
    for (const text of texts) expect(text).not.toMatch(NOT_REQUIRED);
    expect(t.fiscal.activeMessage).not.toMatch(/compliant/i);
  });

  it("fr and ar have no English leftovers in the fiscal texts", () => {
    for (const t of [portalFr, portalAr]) {
      for (const text of Object.values(t.fiscal)) expect(text).not.toMatch(/\b(receipts|compliant|being set up|Ready to install)\b/);
      expect(t.fiscalStatus.unavailable).not.toBe(portalEn.fiscalStatus.unavailable);
    }
    for (const text of Object.values(portalAr.business)) {
      if (typeof text === "string") expect(text).not.toMatch(/fiscalization/i);
    }
  });
});

describe("provider and VAT labels", () => {
  it("translates the provider instead of the English Cloud label", () => {
    for (const t of Object.values(LANGS)) {
      const labels = { none: t.business.providerNone, fiskaly: t.business.providerGermanyFiskaly };
      expect(formatProviderLabel("none", "Not applicable", labels)).toBe(t.business.providerNone);
      expect(formatProviderLabel("fiskaly", "Caisty Fiscal Germany powered by Fiskaly", labels)).toBe(
        t.business.providerGermanyFiskaly,
      );
    }
    expect(portalDe.business.providerNone).toBe("Kein Fiskalanbieter verbunden");
    expect(portalAr.business.providerNone).not.toBe("Not applicable");
  });

  it("business fiscal summary: neutral status, no certified receipts while pending, VAT ID presence", () => {
    const base = {
      companyName: "QA", legalName: "QA", country: "DE", currency: "EUR", vatId: "", taxId: "",
      businessAddress: { street: "", city: "", zip: "" }, complianceStatus: "incomplete",
    };
    const make = (business: Record<string, unknown>) =>
      deriveBusinessState({
        data: { business, customer: { name: "QA" } } as never,
        environmentLabel: "staging",
        locale: "de-DE",
        t: portalDe,
      }).fiscalSummary;
    const de = make({ ...base, ...GERMANY, receiptMode: "certified" });
    expect(de.find((f) => f.id === "receipt_mode")?.value).toBe(portalDe.business.receiptModeStandardUntilCertified);
    expect(de.find((f) => f.id === "vat_status")).toMatchObject({ label: "USt-IdNr.", value: "Nicht hinterlegt" });
    const tn = make({ ...base, ...TUNISIA, country: "TN", currency: "TND", receiptMode: "standard" });
    expect(tn.find((f) => f.id === "status")?.value).toBe("Fiskalmodul nicht aktiviert");
    expect(tn.find((f) => f.id === "provider")?.value).toBe("Kein Fiskalanbieter verbunden");
    const active = make({ ...base, ...ACTIVE, receiptMode: "certified" });
    expect(active.find((f) => f.id === "receipt_mode")?.value).toBe(portalDe.business.receiptModeCertified);
  });
});
