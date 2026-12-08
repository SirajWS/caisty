// TAX.LEGACY.1 — legacy VAT presentation in Portal reports and exports.
// Stored sums only; nothing recalculated. Legacy = version 1 or not recorded.
import { describe, expect, it } from "vitest";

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
