// TAX.LEGACY.1 — legacy VAT presentation in Portal reports and exports.
// Stored sums only; nothing recalculated. Legacy = version 1 or not recorded.
import { describe, expect, it } from "vitest";

import { buildReportsPdfModel } from "../documents/buildReportsPdfModel";
import { buildReportsCsvContent } from "../documents/reportsCsv";
import { buildTaxMatrixTable } from "../documents/financialExportSections";
import { buildReportsDocumentLabels } from "../documents/documentLabels";
import { buildRefundsCsvContent } from "../documents/refundsCsv";
import type { PortalPosFinancialSummary } from "../portalApi";
import { getPortalTranslations } from "../translations";
import { hasLegacyVat, vatCalculationSplit, vatSplitLabel } from "./vatCalculationSplit";

const t = (n: { vat: number; count: number; gross?: number; net?: number }) => ({
  receiptCount: n.count,
  grossMinor: n.gross ?? 0,
  netMinor: n.net ?? 0,
  vatMinor: n.vat,
});

function finance(currency: string, precision: number, legacy: boolean): PortalPosFinancialSummary {
  const origInc = t({ vat: 2076, count: 1, gross: 16000, net: 13924 });
  const origLeg = t({ vat: 3420, count: 2, gross: 18000, net: 14580 });
  const refInc = t({ vat: 319, count: 1 });
  const refLeg = t({ vat: 0, count: 0 });
  return {
    currency,
    currencyPrecision: precision,
    incompleteNetVat: false,
    legacyVatPresent: legacy,
    original: {
      grossMinor: 34000, netMinor: 28504, vatMinor: 5496, incompleteNetVat: false, receiptCount: 3,
      vatByCalculation: { inclusive: origInc, legacy: origLeg },
    },
    refunded: {
      grossMinor: 2000, netMinor: 1681, vatMinor: 319, incompleteNetVat: false,
      vatByCalculation: { inclusive: refInc, legacy: refLeg },
    },
    adjusted: { grossMinor: 32000, netMinor: 26823, vatMinor: 5177, incompleteNetVat: false },
  } as unknown as PortalPosFinancialSummary;
}

describe("TAX.LEGACY.1 Portal VAT split", () => {
  it("mixed V1/V2 period → separate VAT totals and receipt counts that sum to the stored VAT", () => {
    const f = finance("TND", 3, true);
    expect(hasLegacyVat(f)).toBe(true);
    const rows = vatCalculationSplit(f);
    expect(rows.map((r) => [r.id, r.originalMinor, r.refundedMinor, r.adjustedMinor, r.originalReceiptCount])).toEqual([
      ["vat_inclusive", 2076, 319, 1757, 1],
      ["vat_legacy", 3420, 0, 3420, 2],
    ]);
    expect(rows.reduce((s, r) => s + r.originalMinor, 0)).toBe(f.original.vatMinor);
    expect(rows.reduce((s, r) => s + r.adjustedMinor, 0)).toBe(f.adjusted.vatMinor);
  });

  it("no legacy receipts → no split rows (V2 presentation unchanged)", () => {
    expect(vatCalculationSplit(finance("EUR", 2, false))).toEqual([]);
    expect(vatCalculationSplit(null)).toEqual([]);
  });

  it("older Cloud response without vatByCalculation → no split rows", () => {
    const f = { ...finance("TND", 3, true), original: { ...finance("TND", 3, true).original, vatByCalculation: undefined } };
    expect(vatCalculationSplit(f as never)).toEqual([]);
  });

  it("tax matrix shows labelled legacy rows in TND (3 dp) and EUR (2 dp)", () => {
    const labels = buildReportsDocumentLabels(getPortalTranslations("en")) as never;
    const tnd = buildTaxMatrixTable({ finance: finance("TND", 3, true), labels, locale: "en-GB" });
    const legacyRow = tnd.body.find((r) => /as recorded/i.test(String(r[0])));
    expect(legacyRow?.[0]).toMatch(/2/);
    expect(legacyRow?.[1]).toMatch(/3[.,]420/);
    const eur = buildTaxMatrixTable({ finance: finance("EUR", 2, true), labels, locale: "en-GB" });
    expect(eur.body.find((r) => /as recorded/i.test(String(r[0])))?.[1]).toMatch(/34[.,]20/);
    const v2Only = buildTaxMatrixTable({ finance: finance("EUR", 2, false), labels, locale: "en-GB" });
    expect(v2Only.body).toHaveLength(3);
  });

  it("split label fills the receipt count", () => {
    const [inc] = vatCalculationSplit(finance("TND", 3, true));
    expect(vatSplitLabel(inc!, { taxVatInclusive: "V2 · {{count}}", taxVatLegacy: "L · {{count}}" })).toBe("V2 · 1");
  });

  it("refunds CSV carries calculation_version per event", () => {
    const base = { originalGrossMinor: 18000, refundedGrossMinor: 2000, refundedNetMinor: 1681, refundedVatMinor: 319,
      financialApplicable: true, kind: "refund", eventType: "refund", occurredAt: "2026-12-08T10:00:00.000Z" };
    const csv = buildRefundsCsvContent({
      meta: { label: "Today", generatedAt: new Date("2026-12-08T12:00:00.000Z"), timezone: "Africa/Tunis", currency: "TND" } as never,
      page: {
        timezone: "Africa/Tunis", from: "2026-12-08", to: "2026-12-08",
        summary: { currency: "TND", currencyPrecision: 3, payments: {} },
        events: [
          { ...base, eventId: "e2", financialCalculationVersion: 2 },
          { ...base, eventId: "e1", financialCalculationVersion: null },
        ],
      } as never,
    });
    const lines = csv.replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(lines[0]!.split(",").at(-1)).toBe("calculation_version");
    expect(lines.find((l) => l.includes(",e2,"))!.split(",").at(-1)).toBe("2");
    expect(lines.find((l) => l.includes(",e1,"))!.split(",").at(-1)).toBe("");
  });

  it("translations exist in EN, DE, FR and AR", () => {
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const tr = getPortalTranslations(lang) as unknown as {
        receipts: Record<string, string>;
        reports: Record<string, string>;
      };
      for (const k of ["vatAsRecorded", "vatLegacyNotice", "legacyVatCorrection"]) expect(tr.receipts[k], `${lang}.${k}`).toBeTruthy();
      for (const k of ["taxVatInclusive", "taxVatLegacy", "taxLegacyNotice"]) expect(tr.reports[k], `${lang}.${k}`).toBeTruthy();
      expect(tr.reports.taxVatLegacy).toContain("{{count}}");
    }
  });
});

// TAX.LEGACY.1a — the reports PDF/CSV built from a full summary (the shape
// GET /portal/reports/summary returns) carry the split, translated labels and
// the legacy notice. Values: staging period 2026-11-28..2026-12-08.
function fullSummary(legacy = true) {
  const pay = { cashMinor: 0, cardMinor: 0, voucherMinor: 0, otherMinor: 0, unallocatedMinor: 0 };
  const b = (receiptCount: number, grossMinor: number, netMinor: number, vatMinor: number) => ({ receiptCount, grossMinor, netMinor, vatMinor });
  return {
    timezone: "Europe/Berlin", period: "custom", from: "2026-11-28", to: "2026-12-08", hasSalesData: true,
    overview: { revenueMinor: 445600, ordersCount: 37, receiptsCount: 37, refundsCount: 9, averageOrderMinor: 14286, vatMinor: 82292, currency: "TND" },
    posRevenueCents: 445600, onlineRevenueCents: 0, liveOrdersCount: 37, onlineOrdersCount: 0,
    revenueSeries: [], salesByHour: [],
    paymentMethods: { cashMinor: 0, cardMinor: 0, voucherMinor: 0, otherMinor: 0, currency: "TND" },
    onlinePaymentSummary: { cashPaidCents: 0, cardPaidCents: 0, onlinePaidCents: 0, pendingCents: 0, currency: "TND" },
    topProducts: [], topEmployees: [],
    taxes: { netRevenueMinor: 363308, vatMinor: 82292, grossRevenueMinor: 445600, fiscalReceiptsCount: 0, currency: "TND" },
    businessTrends: { bestSalesDay: null, bestSalesHour: null, largestReceiptMinor: 0, mostUsedPayment: null, mostSoldProduct: null, currency: "TND" },
    posFinancial: {
      timezone: "Europe/Berlin", period: { fromInclusive: "2026-11-28", toInclusive: "2026-12-08" },
      currency: "TND", currencyPrecision: 3, incompleteNetVat: false, legacyVatPresent: legacy,
      original: { grossMinor: 528600, netMinor: 431600, vatMinor: 97000, incompleteNetVat: false, receiptCount: 37, payments: pay,
        vatByCalculation: { inclusive: b(6, 78600, 66530, 12070), legacy: b(31, 450000, 365070, 84930) } },
      refunded: { grossMinor: 83000, netMinor: 68292, vatMinor: 14708, incompleteNetVat: false, confirmedEventCount: 9, distinctReceiptCount: 7, payments: pay,
        vatByCalculation: { inclusive: b(4, 35000, 29412, 5588), legacy: b(5, 48000, 38880, 9120) } },
      adjusted: { grossMinor: 445600, netMinor: 363308, vatMinor: 82292, incompleteNetVat: false, payments: pay },
      counts: { unpaidCancellationCount: 0, unpaidCancellationAvailable: true, confirmedRefundEventCount: 9, distinctRefundedReceiptCount: 7, fullyRefundedReceiptCount: 5, partiallyRefundedReceiptCount: 2 },
      averageOriginalReceiptMinor: 14286,
      exclusions: { foreignCurrency: 0, missingCurrency: 0, unsupportedCurrency: 0, invalidFinancial: 0, inconsistentCurrency: 0 },
      mixedCurrency: false, fiscalReceiptsCount: 0,
    },
    productReporting: { products: [] },
  };
}

function docInput(lang: "en" | "de" | "fr" | "ar", legacy = true) {
  const labels = buildReportsDocumentLabels(getPortalTranslations(lang));
  return {
    meta: { businessName: "B", storeName: "S", label: "P", periodFrom: "2026-11-28", periodTo: "2026-12-08",
      generatedAt: new Date("2026-12-08T12:00:00.000Z"), timezone: "Europe/Berlin", currency: "TND", locale: "en-GB",
      reportingSource: "Caisty Cloud", reportingScope: "organization" },
    labels,
    summary: fullSummary(legacy),
  } as never;
}

describe("TAX.LEGACY.1a reports PDF and CSV", () => {
  for (const lang of ["en", "de", "fr", "ar"] as const) {
    it(`PDF tax matrix uses ${lang} split labels and shows the legacy notice`, () => {
      const tr = getPortalTranslations(lang).reports as unknown as Record<string, string>;
      const model = buildReportsPdfModel(docInput(lang));
      const firstCells = model.taxMatrix.body.map((r) => String(r[0]));
      expect(firstCells).toContain(tr.taxVatInclusive!.replace("{{count}}", "6"));
      expect(firstCells).toContain(tr.taxVatLegacy!.replace("{{count}}", "31"));
      expect(model.taxNotice).toContain(tr.taxLegacyNotice);
    });
  }

  it("PDF and CSV agree on the split values; split sums equal the stored VAT", () => {
    const model = buildReportsPdfModel(docInput("en"));
    const legacyRow = model.taxMatrix.body.find((r) => /as recorded/i.test(String(r[0])))!;
    expect(legacyRow.slice(1).map((c) => String(c).replace(/\s/g, " "))).toEqual(["TND 84.930", "TND 9.120", "TND 75.810"]);
    const csv = buildReportsCsvContent(docInput("en"));
    expect(csv).toMatch(/tax_matrix,VAT_LEGACY,,84\.930,9\.120,75\.810/);
    expect(csv).toMatch(/tax_matrix,VAT_INCLUSIVE,,12\.070,5\.588,6\.482/);
    expect(csv).toMatch(/original_receipt_count_legacy,,31/);
    expect(csv).toMatch(/original_receipt_count_inclusive,,6/);
    expect(12070 + 84930).toBe(97000);
  });

  it("V2-only period: no split rows and no legacy notice", () => {
    const model = buildReportsPdfModel(docInput("en", false));
    expect(model.taxMatrix.body).toHaveLength(3);
    expect(model.taxNotice ?? "").not.toMatch(/legacy/i);
    expect(buildReportsCsvContent(docInput("en", false))).not.toContain("VAT_LEGACY");
  });
});
