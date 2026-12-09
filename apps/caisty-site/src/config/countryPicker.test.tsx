import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { ISO_3166_COUNTRIES } from "@caisty/business-currency";

import {
  buildCountryPickerOptions,
  currenciesForCountry,
  isGenericIsoCountry,
} from "./businessCountries";
import { resetCountryConfigCacheForTests } from "../lib/countryConfigClient";
import { BusinessEditForm } from "../components/business/BusinessEditForm";
import { portalAr, portalDe, portalEn, portalFr } from "../lib/translations/portal";
import type { PortalBusinessProfile } from "../lib/portalApi";

const profile = (country: string | null, currency = "EUR") =>
  ({
    companyName: "Caisty",
    legalName: "",
    country,
    currency,
    currencyLockedAt: null,
    defaultLanguage: "en",
    businessAddress: {},
    vatId: "",
    taxId: "",
    fiscalRequired: false,
    fiscalStatus: "not_required",
    complianceStatus: "incomplete",
  }) as unknown as PortalBusinessProfile;

const html = (p: PortalBusinessProfile, language = "en") =>
  renderToStaticMarkup(
    <BusinessEditForm profile={p} loading={false} isLight t={portalEn} language={language} onSaved={() => {}} formId="f" />,
  );

describe("COUNTRY.PICKER.1 picker", () => {
  beforeEach(() => resetCountryConfigCacheForTests());

  it("offers every ISO country exactly once, plus OTHER", () => {
    const { listed, generic, others } = buildCountryPickerOptions("en", (c) => c);
    const codes = [...listed, ...generic, ...others].map((o) => o.code);
    for (const iso of ISO_3166_COUNTRIES) expect(codes).toContain(iso);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toContain("OTHER");
  });

  it("keeps the 16 listed countries first and labels others per UI language", () => {
    const en = buildCountryPickerOptions("en", (c) => c);
    expect(en.listed.map((o) => o.code).slice(0, 2)).toEqual(["DE", "AT"]);
    const jpEn = en.generic.find((o) => o.code === "JP")!;
    const jpDe = buildCountryPickerOptions("de", (c) => c).generic.find((o) => o.code === "JP")!;
    expect(jpEn.label).toBe("Japan");
    expect(jpDe.label).toBe("Japan");
    expect(buildCountryPickerOptions("fr", (c) => c).generic.find((o) => o.code === "DK")!.label).toBe("Danemark");
    expect(buildCountryPickerOptions("ar", (c) => c).generic.find((o) => o.code === "JP")!.label).not.toBe("JP");
  });

  it("renders the grouped picker and a generic notice only for unlisted countries", () => {
    const jp = html(profile("JP", "JPY"));
    expect(jp).toContain('value="JP"');
    expect(jp).toContain(portalEn.countryPicker.otherCountriesGroup);
    expect(jp).toContain(portalEn.countryPicker.genericNotice);
    expect(html(profile("DE"))).not.toContain(portalEn.countryPicker.genericNotice);
    expect(isGenericIsoCountry("OTHER")).toBe(false);
    expect(isGenericIsoCountry("DE")).toBe(false);
    expect(isGenericIsoCountry("JP")).toBe(true);
  });

  it("country suggests a currency without enforcing it", () => {
    const list = currenciesForCountry("JP");
    expect(list[0]).toBe("JPY");
    expect(list).toContain("USD");
    expect(list).toContain("EUR");
    expect(currenciesForCountry("TN")).toEqual(["TND"]);
  });

  it("has countryPicker keys in all four languages", () => {
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      expect(t.countryPicker.otherCountriesGroup.length).toBeGreaterThan(0);
      expect(t.countryPicker.genericNotice.length).toBeGreaterThan(0);
    }
  });
});
