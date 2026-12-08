// TAX.LEGACY.1 — VAT totals split by calculation version (stored values only).
import { describe, expect, it } from "vitest";

import {
  aggregateFinancialReporting,
  type FinancialReportingRefund,
  type FinancialReportingSale,
} from "../financialReporting.js";
import { serializePortalPosFinancial } from "../portalFinancialReportingLoad.js";

const EXTRA = { unpaidCancellationCount: 0, fiscalReceiptsCount: 0 };
const DAY = { fromInclusive: "2026-12-08", toInclusive: "2026-12-08" };

function sale(p: Partial<FinancialReportingSale> & Pick<FinancialReportingSale, "receiptId" | "grossMinor">): FinancialReportingSale {
  return { soldAt: "2026-12-08T10:00:00.000Z", currency: "TND", paid: true, status: "active", ...p };
}
function refund(p: Partial<FinancialReportingRefund> & Pick<FinancialReportingRefund, "eventId" | "receiptId">): FinancialReportingRefund {
  return { occurredAt: "2026-12-08T11:00:00.000Z", eventType: "refund", financialStatus: "confirmed", currency: "TND", ...p };
}

function mixed(currency: string) {
  const sales = [
    // Legacy: version missing / 1 — stored values kept as recorded.
    sale({ receiptId: "l1", grossMinor: 18000, netMinor: 14580, vatMinor: 3420, currency }),
    sale({ receiptId: "l2", grossMinor: 16000, netMinor: 13530, vatMinor: 2470, currency, financialCalculationVersion: 1 }),
    // Version 2 (inclusive).
    sale({ receiptId: "v2", grossMinor: 16000, netMinor: 13924, vatMinor: 2076, currency, financialCalculationVersion: 2 }),
  ];
  const refunds = [
    refund({ eventId: "e1", receiptId: "v2", grossMinor: 2000, netMinor: 1681, vatMinor: 319, currency }),
    refund({ eventId: "e2", receiptId: "l1", grossMinor: 7000, netMinor: 5670, vatMinor: 1330, currency }),
  ];
  return aggregateFinancialReporting({ sales, refunds, period: DAY, timeZone: "Africa/Tunis", activeCurrency: currency });
}

describe("TAX.LEGACY.1 vatByCalculation", () => {
  it("mixed V1/V2 period: separate VAT totals and counts that sum to the stored totals", () => {
    const r = mixed("TND");
    expect(r.original.vatByCalculation).toEqual({
      inclusive: { receiptCount: 1, grossMinor: 16000, netMinor: 13924, vatMinor: 2076 },
      legacy: { receiptCount: 2, grossMinor: 34000, netMinor: 28110, vatMinor: 5890 },
    });
    expect(r.original.vatByCalculation.inclusive.vatMinor + r.original.vatByCalculation.legacy.vatMinor).toBe(
      r.original.vatMinor,
    );
  });

  it("refunds are classed by the original receipt's calculation version", () => {
    const r = mixed("TND");
    expect(r.refunded.vatByCalculation.inclusive).toMatchObject({ receiptCount: 1, vatMinor: 319 });
    expect(r.refunded.vatByCalculation.legacy).toMatchObject({ receiptCount: 1, vatMinor: 1330 });
    expect(r.refunded.vatByCalculation.inclusive.vatMinor + r.refunded.vatByCalculation.legacy.vatMinor).toBe(
      r.refunded.vatMinor,
    );
  });

  it("EUR uses the same stored minor units (no currency mixing)", () => {
    const r = mixed("EUR");
    expect(r.original.vatByCalculation.legacy.vatMinor).toBe(5890);
    const foreign = aggregateFinancialReporting({
      sales: [sale({ receiptId: "x", grossMinor: 100, vatMinor: 16, netMinor: 84, currency: "EUR" })],
      refunds: [],
      period: DAY,
      timeZone: "Africa/Tunis",
      activeCurrency: "TND",
    });
    expect(foreign.original.vatByCalculation.legacy.receiptCount).toBe(0);
  });

  it("serializer flags legacyVatPresent only when legacy receipts exist", () => {
    const withLegacy = serializePortalPosFinancial(mixed("TND"), EXTRA) as { legacyVatPresent: boolean };
    expect(withLegacy.legacyVatPresent).toBe(true);
    const v2Only = aggregateFinancialReporting({
      sales: [sale({ receiptId: "v", grossMinor: 16000, netMinor: 13924, vatMinor: 2076, financialCalculationVersion: 2 })],
      refunds: [],
      period: DAY,
      timeZone: "Africa/Tunis",
      activeCurrency: "TND",
    });
    expect((serializePortalPosFinancial(v2Only, EXTRA) as { legacyVatPresent: boolean }).legacyVatPresent).toBe(false);
  });
});
