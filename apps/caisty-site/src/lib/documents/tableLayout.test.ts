// REPORTS.PDF.LAYOUT.1 — PDF tables fit the printable width, long names wrap without loss,
// and the layout never changes a number or an identity.
import { describe, expect, it } from "vitest";

import { CaistyPdfDocument } from "./baseDocument";
import { buildReceiptsListDocumentLabels } from "./documentLabels";
import { buildReceiptsListPdfModel } from "./buildReceiptsListPdfModel";
import { computeColumnWidths, MIN_COLUMN_WIDTH_MM, wrapCellText } from "./tableLayout";
import { getPortalTranslations } from "../translations";
import type { DocumentMeta } from "./types";

const PORTRAIT_CONTENT_WIDTH = 210 - 14 - 14;
const LANDSCAPE_CONTENT_WIDTH = 297 - 14 - 14;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

const meta: DocumentMeta = {
  businessName: "Demo GmbH",
  storeName: "Main",
  label: "Today",
  generatedAt: new Date("2026-07-16T14:00:00.000Z"),
  timezone: "Europe/Berlin",
  currency: "EUR",
  locale: "en-US",
};

describe("computeColumnWidths", () => {
  it("keeps natural widths and spans the content width when everything fits", () => {
    const widths = computeColumnWidths(
      [
        { natural: 20, longestWord: 20, numeric: false },
        { natural: 30, longestWord: 12, numeric: true },
      ],
      182,
      4,
    );
    expect(sum(widths)).toBeCloseTo(182, 6);
    expect(widths[1]! / widths[0]!).toBeCloseTo(34 / 24, 6);
  });

  it("never exceeds the available width and keeps numeric columns whole when text can wrap", () => {
    const widths = computeColumnWidths(
      [
        { natural: 90, longestWord: 25, numeric: false },
        { natural: 90, longestWord: 25, numeric: false },
        { natural: 24, longestWord: 24, numeric: true },
        { natural: 24, longestWord: 24, numeric: true },
      ],
      182,
      4,
    );
    expect(sum(widths)).toBeCloseTo(182, 6);
    expect(widths[2]).toBeGreaterThanOrEqual(24 + 4 - 1e-6);
    expect(widths[3]).toBeGreaterThanOrEqual(24 + 4 - 1e-6);
  });

  it("scales down uniformly when even the minimum layout is too wide", () => {
    const cols = Array.from({ length: 12 }, () => ({ natural: 40, longestWord: 40, numeric: true }));
    const widths = computeColumnWidths(cols, 182, 4);
    expect(sum(widths)).toBeLessThanOrEqual(182 + 1e-6);
    expect(Math.min(...widths)).toBeGreaterThan(0);
  });

  it("returns nothing for no columns and respects the minimum width", () => {
    expect(computeColumnWidths([], 182, 4)).toEqual([]);
    const [w] = computeColumnWidths([{ natural: 0, longestWord: 0, numeric: false }], 10, 4);
    expect(w).toBeGreaterThanOrEqual(MIN_COLUMN_WIDTH_MM - 1e-6);
  });
});

describe("wrapCellText", () => {
  const measure = (s: string) => s.length;
  it("is lossless: spaces wrap, long tokens are hard-broken, nothing is dropped", () => {
    const name = "Maximiliane-Konstantinopoulos-Schwarzenberger";
    const lines = wrapCellText(name, 12, measure);
    expect(lines.join("")).toBe(name);
    expect(lines.every((l) => l.length <= 12)).toBe(true);
    const spaced = "Anna Maria von Hohenzollern";
    expect(wrapCellText(spaced, 10, measure).join("").replace(/ /g, "")).toBe(spaced.replace(/ /g, ""));
  });
  it("keeps an explicit empty cell and explicit line breaks", () => {
    expect(wrapCellText("", 10, measure)).toEqual([""]);
    expect(wrapCellText("a\nb", 10, measure)).toEqual(["a", "b"]);
  });
});

describe("CaistyPdfDocument.layoutTable", () => {
  const longCashier = "Maximiliane-Konstantinopoulos-Schwarzenberger";
  const longProduct = "Premium Artisanal Cold Brew Coffee Concentrate Extra Large Family Bottle 1000ml";

  function productTable() {
    return {
      head: ["#", "Product", "Category", "Qty", "Share", "Revenue", "Refunded", "Adjusted"],
      body: [
        ["1", longProduct, "Beverages and long category name", "1,250", "41.2 %", "€12,345.67", "€123.45", "€12,222.22"],
        ["2", "Cola", "Beverages", "20", "5.0 %", "€40.00", "€0.00", "€40.00"],
      ],
      columnStyles: { 3: { halign: "right" as const }, 5: { halign: "right" as const } },
    };
  }

  it("portrait product table fits the printable width and keeps the full product name", () => {
    const pdf = new CaistyPdfDocument();
    const layout = pdf.layoutTable(productTable());
    expect(sum(layout.widths)).toBeLessThanOrEqual(PORTRAIT_CONTENT_WIDTH);
    expect(layout.body[0]![1]!.replace(/\n/g, " ")).toBe(longProduct);
  });

  it("amount columns are never broken across lines", () => {
    const pdf = new CaistyPdfDocument();
    const t = productTable();
    const layout = pdf.layoutTable(t);
    for (const col of [3, 4, 5, 6, 7]) {
      t.body.forEach((row, r) => expect(layout.body[r]![col]).toBe(row[col]));
    }
  });

  it("11-column landscape receipts table (cashier + fiscal columns) fits, nothing clipped", () => {
    const pdf = new CaistyPdfDocument({ orientation: "landscape" });
    const head = ["Receipt", "Date", "Time", "Device", "Cashier", "Payment", "Original", "Refunded", "Remaining", "Status", "Fiscal"];
    const body = [
      ["R20261204-K20-0001", "16 Jul 2026", "10:00", "K20 Kassenterminal Vorne", longCashier, "Card", "€1,234.50", "€0.00", "€1,234.50", "Active", "Pending"],
    ];
    const layout = pdf.layoutTable({ head, body, columnStyles: { 6: { halign: "right" }, 7: { halign: "right" }, 8: { halign: "right" } } });
    expect(sum(layout.widths)).toBeLessThanOrEqual(LANDSCAPE_CONTENT_WIDTH);
    expect(layout.widths.length).toBe(11);
    expect(layout.body[0]![0]!.replace(/\n/g, "")).toBe("R20261204-K20-0001");
    expect(layout.body[0]![4]!.replace(/\n/g, "")).toBe(longCashier);
    expect(layout.body[0]![10]!.replace(/\n/g, "")).toBe("Pending");
    expect(layout.body[0]!.slice(6, 9)).toEqual(["€1,234.50", "€0.00", "€1,234.50"]);
  });

  it("drawTable returns the widths it used and produces a PDF", () => {
    const pdf = new CaistyPdfDocument();
    pdf.setFooterLabels({ generatedBy: "g", website: "w" });
    const t = productTable();
    const widths = pdf.drawTable(t);
    expect(widths).toHaveLength(8);
    expect(sum(widths)).toBeLessThanOrEqual(PORTRAIT_CONTENT_WIDTH);
    expect(pdf.output().startsWith("%PDF")).toBe(true);
  });

  it("a table without rows reports no widths", () => {
    expect(new CaistyPdfDocument().drawTable({ head: ["a"], body: [], emptyMessage: "none" })).toEqual([]);
  });
});

describe("receipts list model survives the layout unchanged (en / de / fr)", () => {
  const base = {
    localReceiptId: "lr",
    issuedAt: "2026-07-16T10:00:00.000Z",
    customer: null,
    paymentMethod: "cash",
    status: "active" as const,
    fiscalStatus: "signed",
    amountCents: 123450,
    currency: "EUR",
    items: [],
    printCount: 0,
    reprintCount: 0,
    lastEventType: null,
    lastEventAt: null,
  };

  for (const lang of ["en", "de", "fr"] as const) {
    it(`${lang}: every cell keeps its text; receipt numbers and amounts are identical`, () => {
      const t = getPortalTranslations(lang);
      const labels = buildReceiptsListDocumentLabels(t);
      const model = buildReceiptsListPdfModel({
        meta,
        labels,
        page: {
          timezone: "Europe/Berlin",
          period: "custom",
          from: "2026-07-16",
          to: "2026-07-16",
          summary: {
            receiptsCount: 1,
            activeCount: 1,
            printedCount: 0,
            reprintedCount: 0,
            refundsCount: 0,
            posRevenueCents: 123450,
            paymentSummary: { cashCents: 123450, cardCents: 0, voucherCents: 0, otherCents: 0, currency: "EUR" },
          },
          receipts: [
            { ...base, id: "a", receiptNumber: "R20261204-K20-0001", deviceName: "POS-1", stationCode: "K20", cashier: "Maximiliane-Konstantinopoulos-Schwarzenberger" },
          ],
          pagination: { total: 1, limit: 50, offset: 0, page: 1, totalPages: 1 },
        },
      });
      const pdf = new CaistyPdfDocument({ orientation: "landscape" });
      const layout = pdf.layoutTable({ head: model.table.head, body: model.table.body });
      expect(sum(layout.widths)).toBeLessThanOrEqual(LANDSCAPE_CONTENT_WIDTH);
      const normalise = (s: string) => s.replace(/\n/g, "").replace(/ /g, "");
      model.table.body.forEach((row, r) =>
        row.forEach((cell, c) => expect(normalise(layout.body[r]![c]!)).toBe(normalise(cell))),
      );
      model.table.head.forEach((cell, c) => expect(normalise(layout.head[c]!)).toBe(normalise(cell)));
      expect(model.table.body[0]![0]).toBe("R20261204-K20-0001");
      expect(model.table.body[0]!.some((cell) => /1[.,\s\u202f\u00a0]?234[.,]50/.test(cell))).toBe(true);
    });
  }
});
