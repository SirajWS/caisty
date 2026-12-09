import { isSupportedBusinessCurrency } from "@caisty/business-currency";
import { formatProviderLabel } from "../caistyTerminology";
import { deriveFiscalVisibility } from "../useFiscalVisibility";
import type {
  BusinessData,
  BusinessDerivedState,
  BusinessField,
  BusinessSetupProgress,
  DeriveBusinessInput,
} from "./types";

function notConfigured(t: DeriveBusinessInput["t"]): string {
  return t.business.center.notConfigured;
}

function countryLabel(
  code: string | null | undefined,
  t: DeriveBusinessInput["t"],
  locale?: string,
): string {
  if (!code?.trim()) return notConfigured(t);
  const key = code.trim() as keyof typeof t.business.countries;
  const translated = t.business.countries[key];
  if (translated) return translated;
  // COUNTRY.PICKER.1 — any other ISO country is named via Intl.DisplayNames.
  try {
    const name = new Intl.DisplayNames([locale || "en"], { type: "region" }).of(
      code.trim().toUpperCase(),
    );
    if (name && name !== code.trim().toUpperCase()) return name;
  } catch {
    /* fall through */
  }
  return code;
}

function fiscalStatusLabel(
  status: string | null | undefined,
  t: DeriveBusinessInput["t"],
): string {
  if (!status?.trim()) return notConfigured(t);
  const key = status as keyof typeof t.business.statusFiscal;
  return t.business.statusFiscal[key] ?? status;
}

function receiptModeLabel(
  mode: string | null | undefined,
  t: DeriveBusinessInput["t"],
  fiscalStatus?: string | null,
): string {
  // FISCAL.WORDING.1 — certified receipts only while the fiscal module is active.
  if ((mode === "certified" || mode === "certified_germany") && fiscalStatus !== "active") {
    return t.business.receiptModeStandardUntilCertified;
  }
  switch (mode) {
    case "standard":
      return t.business.receiptModeStandard;
    case "certified":
      return t.business.receiptModeCertified;
    case "standard_until_certified":
      return t.business.receiptModeStandardUntilCertified;
    case "certified_germany":
      return t.business.receiptModeCertifiedGermany;
    default:
      return mode?.trim() ? mode : notConfigured(t);
  }
}

function field(id: string, label: string, value: string): BusinessField {
  return { id, label, value };
}

function deriveSetup(data: BusinessData, t: DeriveBusinessInput["t"]): BusinessSetupProgress {
  const c = t.business.center;
  const { business } = data;

  if (!business) {
    return {
      percent: 0,
      missingItems: [c.setupMissingProfile],
      complete: false,
    };
  }

  const fiscal = deriveFiscalVisibility(business);
  const addr = business.businessAddress;
  const country = business.country?.trim() || "";
  const currency = business.currency?.trim().toUpperCase() || "";
  // BUSINESS.PROFILE.FIX.1 — mirror the Cloud profile requirements: legal name
  // is required and the currency must be a supported ISO 4217 code. The country
  // only suggests a currency (CURRENCY.INTL.2), it never restricts it.
  const currencyValid = Boolean(currency) && isSupportedBusinessCurrency(currency);

  const checks: Array<{ label: string; done: boolean }> = [
    { label: c.fieldCompanyName, done: Boolean(business.companyName?.trim()) },
    { label: c.fieldLegalName, done: Boolean(business.legalName?.trim()) },
    { label: c.fieldCountry, done: Boolean(country) },
    { label: c.fieldStoreCurrency, done: currencyValid },
    { label: c.fieldStreet, done: Boolean(addr?.street?.trim()) },
    { label: c.fieldCity, done: Boolean(addr?.city?.trim()) },
    { label: c.fieldZip, done: Boolean(addr?.zip?.trim()) },
  ];

  if (fiscal.fiscalRequired) {
    checks.push(
      { label: c.fieldVatId, done: Boolean(business.vatId?.trim()) },
      { label: c.fieldTaxNumber, done: Boolean(business.taxId?.trim()) },
      { label: c.setupMissingFiscal, done: fiscal.isActive },
    );
  }

  // Cloud is authoritative for profile completeness (not fiscal compliance or
  // POS financial readiness): never report 100% while it says "incomplete".
  if (business.complianceStatus === "incomplete" && checks.every((item) => item.done)) {
    checks.push({ label: c.setupMissingProfile, done: false });
  }

  const doneCount = checks.filter((item) => item.done).length;
  const missingItems = checks.filter((item) => !item.done).map((item) => item.label);
  const percent = Math.round((doneCount / checks.length) * 100);

  return {
    percent,
    missingItems,
    complete: missingItems.length === 0,
  };
}

function deriveFiscalSummary(input: DeriveBusinessInput): BusinessField[] {
  const c = input.t.business.center;
  const { business } = input.data;
  const nc = notConfigured(input.t);

  if (!business) {
    return [
      field("country", c.fieldCountry, nc),
      field("provider", c.fieldFiscalProvider, nc),
      field("status", c.fieldFiscalStatus, nc),
      field("receipt_mode", c.fieldReceiptMode, nc),
      field("vat_status", c.fieldVatStatus, c.vatStatusNotConfigured),
    ];
  }

  const provider = formatProviderLabel(
    business.fiscalProvider,
    business.providerLabel ?? business.fiscalConfigurationLabel,
    { none: input.t.business.providerNone, fiskaly: input.t.business.providerGermanyFiskaly },
  );

  const vatStatus = business.vatId?.trim()
    ? c.vatStatusConfigured
    : c.vatStatusNotConfigured;

  const fields: BusinessField[] = [
    field("country", c.fieldCountry, countryLabel(business.country, input.t, input.locale)),
    field("provider", c.fieldFiscalProvider, provider),
    field("status", c.fieldFiscalStatus, fiscalStatusLabel(business.fiscalStatus, input.t)),
    field("receipt_mode", c.fieldReceiptMode, receiptModeLabel(business.receiptMode, input.t, business.fiscalStatus)),
    field("vat_status", c.fieldVatStatus, vatStatus),
  ];

  return fields;
}

export function deriveBusinessState(input: DeriveBusinessInput): BusinessDerivedState {
  return {
    setup: deriveSetup(input.data, input.t),
    fiscalSummary: deriveFiscalSummary(input),
    hasProfile: Boolean(input.data.business),
  };
}
