// F-06 (FIX.03A) — Germany in Core 1.0 (International Edition): no fiscal
// provider, standard receipts, no pending/certified state, no surcharge, and
// nothing blocks the organization.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

import { countryConfigService } from "../CountryConfigService.js";
import { providerTypeFromConfig } from "../deriveFiscalFromCountryConfig.js";
import {
  applyCountryFiscalRules,
  computeComplianceStatus,
  computePosConfigurationStatus,
  customerFacingFiscalStatus,
  deriveReceiptMode,
} from "../../lib/businessProfileRules.js";
import { SEED_COUNTRY_CONFIG } from "./fixtures.js";

/** The Germany row as migration 060 leaves it. */
const CORE1 = SEED_COUNTRY_CONFIG.map((entry) =>
  entry.code === "DE"
    ? { ...entry, fiscalProvider: null, receiptMode: "standard" as const, fiscalSurchargeCents: 0 }
    : entry,
);

const COMPLETE_BUSINESS = {
  companyName: "Café Berlin",
  legalName: "Café Berlin GmbH",
  businessAddress: { street: "Musterstraße 1", city: "Berlin", zip: "10115", country: "DE" },
};

describe("F-06 Germany in Core 1.0", () => {
  beforeEach(() => {
    countryConfigService.resetForTests();
    countryConfigService.seedForTests(CORE1);
  });

  it("no provider, standard receipts, no surcharge", () => {
    const rules = applyCountryFiscalRules("DE");
    expect(rules.fiscalProvider).toBe("none");
    expect(rules.fiscalStatus).toBe("required_soon");
    expect(deriveReceiptMode("DE")).toBe("standard");
    expect(countryConfigService.getFiscalSurcharge("DE")).toBe(0);
    expect(providerTypeFromConfig("DE", "none")).toBe("none");
  });

  it("is shown as not available yet, never pending or certified", () => {
    const status = customerFacingFiscalStatus(applyCountryFiscalRules("DE").fiscalStatus);
    expect(status).toBe("required_coming_soon");
    expect(status).not.toBe("pending_setup");
  });

  it("does not block a complete German business", () => {
    const fiscalStatus = applyCountryFiscalRules("DE").fiscalStatus;
    const complianceStatus = computeComplianceStatus({ country: "DE", ...COMPLETE_BUSINESS, fiscalStatus });
    expect(complianceStatus).toBe("ready");
    expect(computePosConfigurationStatus({ country: "DE", fiscalStatus, complianceStatus })).toBe("ready");
  });

  it("migration 060 writes exactly that Germany row", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../../drizzle/060_country_config_de_core1.sql", import.meta.url)),
      "utf8",
    );
    expect(sql).toMatch(/fiscal_provider = NULL/);
    expect(sql).toMatch(/receipt_mode = 'standard'/);
    expect(sql).toMatch(/fiscal_surcharge_cents = 0/);
    expect(sql).toMatch(/WHERE code = 'DE'/);
  });
});
