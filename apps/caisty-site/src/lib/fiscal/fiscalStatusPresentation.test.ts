import { describe, expect, it } from "vitest";

import { portalEn } from "../translations/portal/en";
import { portalDe } from "../translations/portal/de";
import { portalFr } from "../translations/portal/fr";
import { portalAr } from "../translations/portal/ar";
import {
  presentFiscalStatus,
  resolveFiscalPresentationState,
  type FiscalConfigInput,
} from "./fiscalStatusPresentation";

const L = portalEn.fiscalStatus;

const NON_FISCAL: FiscalConfigInput = {
  fiscalRequired: false,
  fiscalStatus: "not_required",
  providerType: "none",
  provider: "none",
};
const REQUIRED_SOON: FiscalConfigInput = {
  fiscalRequired: true,
  fiscalStatus: "required_coming_soon",
  providerType: "coming_soon",
  provider: "none",
};
const SETUP_PENDING: FiscalConfigInput = {
  fiscalRequired: true,
  fiscalStatus: "pending_setup",
  providerType: "api_service",
  provider: "fiskaly",
};
const ACTIVE: FiscalConfigInput = {
  fiscalRequired: true,
  fiscalStatus: "active",
  providerType: "api_service",
  provider: "fiskaly",
};

describe("FISCAL.STATUS.1 state resolution", () => {
  it("no configuration or no integration means the non-fiscal edition", () => {
    expect(resolveFiscalPresentationState(null)).toBe("non_fiscal");
    expect(resolveFiscalPresentationState(undefined)).toBe("non_fiscal");
    expect(resolveFiscalPresentationState({})).toBe("non_fiscal");
    expect(resolveFiscalPresentationState(NON_FISCAL)).toBe("non_fiscal");
  });

  it("F-06: without an active integration a required country gets standard receipts; only an error is unavailable", () => {
    expect(resolveFiscalPresentationState(REQUIRED_SOON)).toBe("non_fiscal");
    expect(
      resolveFiscalPresentationState({ fiscalRequired: true, fiscalStatus: "required" }),
    ).toBe("non_fiscal");
    expect(
      resolveFiscalPresentationState({ fiscalRequired: true, fiscalStatus: "error", providerType: "api_service" }),
    ).toBe("required_unavailable");
    // "active" without a usable provider cannot be an active integration.
    expect(
      resolveFiscalPresentationState({ fiscalRequired: true, fiscalStatus: "active", providerType: "none" }),
    ).toBe("non_fiscal");
  });

  it("F-06: a pending setup is a standard receipt (Core 1.0 has no fiscal adapter); active stays active", () => {
    expect(resolveFiscalPresentationState(SETUP_PENDING)).toBe("non_fiscal");
    expect(resolveFiscalPresentationState(ACTIVE)).toBe("active");
  });
});

describe("FISCAL.STATUS.1 presentation of the stored pending status", () => {
  const present = (config: FiscalConfigInput | null, stored: string) =>
    presentFiscalStatus({ config, storedStatus: stored, labels: L });

  it("International Edition (no integration): neutral wording, never 'pending'", () => {
    const p = present(null, "pending");
    expect(p.state).toBe("non_fiscal");
    expect(p.label).toBe("Standard receipt");
    expect(p.label.toLowerCase()).not.toContain("pending");
    expect(`${p.label} ${p.note ?? ""}`.toLowerCase()).not.toContain("not fiscally signed");
    expect(p.tone).toBe("neutral");
    expect(p.storedStatus).toBe("pending"); // stored value is untouched
    expect(present(NON_FISCAL, "pending").state).toBe("non_fiscal");
  });

  it("F-06: required later (e.g. Germany) — standard receipt, no 'not available' wording on the receipt", () => {
    const p = present(REQUIRED_SOON, "pending");
    expect(p.state).toBe("non_fiscal");
    expect(p.label).toBe(L.nonFiscal);
    expect(p.note).not.toBe(L.requiredUnavailableNote);
  });

  it("F-06: pending setup — standard receipt, never 'setup pending'", () => {
    const p = present(SETUP_PENDING, "pending");
    expect(p.state).toBe("non_fiscal");
    expect(p.label).toBe(L.nonFiscal);
    expect(p.label).not.toBe(L.setupPending);
  });

  it("active integration shows the real stored status", () => {
    expect(present(ACTIVE, "pending").label).toBe(L.activePending);
    expect(present(ACTIVE, "signed")).toMatchObject({ label: L.activeSigned, tone: "success" });
    expect(present(ACTIVE, "failed")).toMatchObject({ label: L.activeFailed, tone: "danger" });
    expect(present(ACTIVE, "signed").showsStoredStatus).toBe(true);
  });

  it("a real stored signature result is never hidden, whatever the configuration", () => {
    expect(present(null, "signed").label).toBe(L.activeSigned);
    expect(present(NON_FISCAL, "failed").label).toBe(L.activeFailed);
    expect(present(null, "queued").label).toBe("Queued");
  });

  it.each([
    ["en", portalEn],
    ["de", portalDe],
    ["fr", portalFr],
    ["ar", portalAr],
  ])("%s wording never claims compliance", (_lang, t) => {
    const texts = Object.values(t.fiscalStatus).join(" ").toLowerCase();
    for (const banned of ["compliant", "certified", "tse", "konform", "zertifiziert", "conforme", "certifié", "متوافق", "معتمد"]) {
      expect(texts).not.toContain(banned);
    }
  });
});
