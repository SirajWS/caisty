import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BusinessEditForm } from "./BusinessEditForm";
import { businessSaveErrorMessage } from "../../lib/business/businessSaveErrors";
import { portalAr, portalDe, portalEn, portalFr } from "../../lib/translations/portal";
import type { PortalBusinessProfile } from "../../lib/portalApi";

const profile = (overrides: Record<string, unknown> = {}) =>
  ({
    companyName: "Caisty",
    legalName: "",
    country: "TN",
    currency: "TND",
    currencyLockedAt: "2026-11-19T14:31:07.274Z",
    defaultLanguage: "en",
    businessAddress: { street: "Rue 1", city: "Tunis", zip: "1000", country: "TN" },
    vatId: "",
    taxId: "",
    fiscalRequired: false,
    fiscalStatus: "not_required",
    complianceStatus: "incomplete",
    ...overrides,
  }) as unknown as PortalBusinessProfile;

const render = (p: PortalBusinessProfile) =>
  renderToStaticMarkup(
    <BusinessEditForm profile={p} loading={false} isLight t={portalEn} onSaved={() => {}} formId="f" />,
  );

const selectFor = (html: string, optionValue: string) => {
  const at = html.indexOf(`value="${optionValue}"`);
  return html.slice(html.lastIndexOf("<select", at), at);
};

describe("BUSINESS.PROFILE.FIX.1 business form lock", () => {
  it("locks country and currency after POS activation and shows the hint", () => {
    const html = render(profile());
    expect(selectFor(html, "DE")).toMatch(/\sdisabled=""/);
    expect(selectFor(html, "TND")).toMatch(/\sdisabled=""/);
    expect(html).toContain(portalEn.business.countryCurrencyLockedHint);
  });

  it("keeps country and currency editable before activation", () => {
    const html = render(profile({ currencyLockedAt: null }));
    expect(selectFor(html, "DE")).not.toMatch(/\sdisabled=""/);
    expect(selectFor(html, "TND")).not.toMatch(/\sdisabled=""/);
    expect(html).not.toContain(portalEn.business.countryCurrencyLockedHint);
  });

  it("keeps language and address editable while locked", () => {
    const html = render(profile());
    expect(selectFor(html, "fr")).not.toMatch(/\sdisabled=""/);
    // Only the country and currency selects are disabled; no input is.
    expect(html).not.toMatch(/<input[^>]*\sdisabled=""/);
    expect(html.match(/\sdisabled=""/g)).toHaveLength(2);
  });

  it("translates lock and validation errors in EN, DE, FR and AR", () => {
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      for (const code of ["country_locked", "currency_locked", "invalid_currency", "invalid_country"]) {
        const msg = businessSaveErrorMessage(Object.assign(new Error("x"), { code }), t.business);
        expect(typeof msg).toBe("string");
        expect(msg).not.toContain("_");
      }
      expect(t.business.countryCurrencyLockedHint.length).toBeGreaterThan(10);
    }
    expect(businessSaveErrorMessage(Object.assign(new Error("x"), { code: "other" }), portalEn.business)).toBeNull();
    expect(businessSaveErrorMessage(new Error("x"), portalDe.business)).toBeNull();
  });
});

describe("CURRENCY.INTL.2 business form", () => {
  it("shows a locked-currency banner after activation, in every language", () => {
    const html = render(profile());
    expect(html).toContain('data-testid="business-currency-locked-banner"');
    expect(html).toContain(portalEn.currencyIntl.lockedBanner.replace("{currency}", "TND"));
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      expect(t.currencyIntl.lockedBanner).toContain("{currency}");
      expect(t.currencyIntl.timezoneSuggestion).toContain("{timezone}");
    }
  });

  it("shows no locked banner before activation", () => {
    expect(render(profile({ currencyLockedAt: null }))).not.toContain("business-currency-locked-banner");
  });

  it("suggests a timezone for a single-zone country but never applies it", () => {
    const html = render(profile({ currencyLockedAt: null, timezone: null }));
    expect(html).toContain('data-testid="business-timezone-suggestion"');
    expect(html).toContain("Africa/Tunis");
    // Not selected: the select keeps the explicit 'not set' value.
    expect(html).not.toMatch(/<option[^>]*selected[^>]*value="Africa\/Tunis"/);
  });

  it("does not suggest a timezone for a multi-zone country", () => {
    const html = render(profile({ country: "US", currency: "USD", currencyLockedAt: null, timezone: null }));
    expect(html).not.toContain("business-timezone-suggestion");
  });

  it("maps invalid_timezone to a translated message", () => {
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      const msg = businessSaveErrorMessage(
        Object.assign(new Error("x"), { code: "invalid_timezone" }),
        t.business,
        t.currencyIntl,
      );
      expect(msg).toBe(t.currencyIntl.errorInvalidTimezone);
    }
  });
});

