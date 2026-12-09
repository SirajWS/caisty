// REPORTS.PDF.LAYOUT.2 — remaining reports PDF layout issues.
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaistyPdfDocument } from "./baseDocument";
import { buildProductStatsTable } from "./financialExportSections";
import { buildReportsDocumentLabels } from "./documentLabels";
import { portalEn } from "../translations/portal/en";
import { portalDe } from "../translations/portal/de";
import { portalFr } from "../translations/portal/fr";
import { portalAr } from "../translations/portal/ar";

const LANGS = [portalEn, portalDe, portalFr, portalAr];

afterEach(() => vi.restoreAllMocks());

describe("hourly table heading", () => {
  it("is not the POS revenue summary heading, in every language", () => {
    for (const t of LANGS) {
      const labels = buildReportsDocumentLabels(t);
      expect(labels.periodBucketsTitle).toBeTruthy();
      expect(labels.periodBucketsTitle).not.toBe(labels.financialSummaryTitle);
    }
    expect(buildReportsDocumentLabels(portalDe).periodBucketsTitle).toBe("POS-Umsatz nach Zeitraum");
  });
});

describe("product table refunded quantity", () => {
  const labels = buildReportsDocumentLabels(portalDe) as never;
  const product = (over: Record<string, unknown>) => ({
    productKey: "k",
    productName: "QA Pain 0%",
    sku: "p_core1k01pain",
    originalQuantity: 1,
    refundedQuantity: null,
    adjustedQuantity: 1,
    originalGrossMinor: 300,
    refundedGrossMinor: 0,
    adjustedGrossMinor: 300,
    ...over,
  });
  const table = (products: unknown[]) =>
    buildProductStatsTable({
      finance: { currency: "TND" } as never,
      productReporting: { products } as never,
      labels: { ...(labels as object), ...(buildReportsDocumentLabels(portalDe) as object) } as never,
      locale: "de-DE",
    });

  it("shows 0 (not a dash) when nothing was refunded; amounts and identities unchanged", () => {
    const row = table([product({})]).body[0]!;
    expect(row[0]).toBe("QA Pain 0%");
    expect(row[1]).toBe("p_core1k01pain");
    expect(row[3]).toBe("0");
    expect(row.slice(5).map((v) => v.replace(/\s/g, " "))).toEqual(["0,300 TND", "0,000 TND", "0,300 TND"]);
  });

  it("keeps the real refunded quantity and the dash when a refunded quantity is unknown", () => {
    expect(table([product({ refundedQuantity: 2, refundedGrossMinor: 14000 })]).body[0]![3]).toBe("2");
    expect(table([product({ refundedQuantity: null, refundedGrossMinor: 700 })]).body[0]![3]).toBe("—");
  });
});

describe("table width", () => {
  it("draws the fixed-width table without the autotable 'could not fit page' message", () => {
    const messages: string[] = [];
    for (const k of ["log", "warn", "error"] as const) {
      vi.spyOn(console, k).mockImplementation((...args: unknown[]) => {
        messages.push(String(args[0]));
      });
    }
    const pdf = new CaistyPdfDocument();
    const widths = pdf.drawTable({
      head: ["Zeitfenster", "Originale POS-Verkäufe", "Original", "Erstattet", "Bereinigt", "Nettoumsatz", "MwSt."],
      body: [
        ["02:00", "2", "21,000 TND", "0,000 TND", "21,000 TND", "17,647 TND", "3,353 TND"],
        ["04:00", "1", "0,300 TND", "14,000 TND", "-13,700 TND", "-11,465 TND", "-2,235 TND"],
      ],
    });
    expect(widths.length).toBe(7);
    expect(messages.filter((m) => /could not fit page/.test(m))).toEqual([]);
  });
});
