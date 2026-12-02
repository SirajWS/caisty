import { describe, expect, it } from "vitest";

import { portalAr } from "./ar";
import { portalDe } from "./de";
import { portalEn } from "./en";
import { portalFr } from "./fr";

const required = [
  "kpiRevenueAdjusted",
  "financeOriginal",
  "financeRefunded",
  "financeAdjusted",
  "statusPartialRefund",
  "statusFullyRefunded",
  "currencyForeign",
  "posFinancialUnavailable",
  "financeCancellationLimitation",
  "taxFiscalCount",
] as const;

describe("reports finance translations", () => {
  it("defines EN/DE/FR/AR chart and product labels", () => {
    for (const locale of [portalEn, portalDe, portalFr, portalAr]) {
      expect(locale.reports.chartLegendOriginal.length).toBeGreaterThan(0);
      expect(locale.reports.chartLegendRefunded.length).toBeGreaterThan(0);
      expect(locale.reports.chartLegendAdjusted.length).toBeGreaterThan(0);
      expect(locale.reports.rankingAdjustedGross.length).toBeGreaterThan(0);
      expect(locale.reports.colOriginalQty.length).toBeGreaterThan(0);
      expect(locale.reports.skuIdentitiesTitle.length).toBeGreaterThan(0);
    }
  });
});

describe("receipts finance translations", () => {
  it("defines EN/DE/FR/AR receipts period and remaining labels", () => {
    expect(portalEn.receipts.financePeriodHint.length).toBeGreaterThan(0);
    expect(portalDe.receipts.financePeriodHint.length).toBeGreaterThan(0);
    expect(portalFr.receipts.financePeriodHint.length).toBeGreaterThan(0);
    expect(portalAr.receipts.financePeriodHint.length).toBeGreaterThan(0);
    expect(portalEn.receipts.remainingAmount.length).toBeGreaterThan(0);
    expect(portalDe.receipts.remainingAmount.length).toBeGreaterThan(0);
    expect(portalFr.receipts.remainingAmount.length).toBeGreaterThan(0);
    expect(portalAr.receipts.remainingAmount.length).toBeGreaterThan(0);
  });
});

describe("dashboard finance translations", () => {
  it("defines EN/DE/FR/AR labels", () => {
    for (const key of required) {
      expect(portalEn.dashboard.live[key].length).toBeGreaterThan(0);
      expect(portalDe.dashboard.live[key].length).toBeGreaterThan(0);
      expect(portalFr.dashboard.live[key].length).toBeGreaterThan(0);
      expect(portalAr.dashboard.live[key].length).toBeGreaterThan(0);
    }
  });
});
