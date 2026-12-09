import { describe, expect, it } from "vitest";

import {
  arabicCurrencySymbols,
  fontSegments,
  logicalRuns,
  normalizeArabicPdfText,
  visualRuns,
} from "./arabicText";
import { CaistyPdfDocument } from "./baseDocument";
import { formatDocumentMoney } from "./formatters";

// REPORTS.PDF.ARABIC.1 — Arabic PDF text: shaping, RTL order, numbers, fonts.
const identity = (text: string) => text;
const visual = (text: string) =>
  visualRuns(text, true, identity).map((run) => run.text).join("|");

/** Latin-font strings drawn in a PDF ("(...) Tj"). */
function latinStrings(pdf: string): string[] {
  const out: string[] = [];
  const re = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(pdf))) out.push(m[1]!.replace(/\\(.)/g, "$1"));
  return out;
}

describe("Arabic bidi runs", () => {
  it("keeps an amount and its currency code in one left-to-right run", () => {
    expect(logicalRuns("21.300 TND", true)).toEqual([{ text: "21.300 TND", rtl: false }]);
    expect(logicalRuns("-13.700 TND", true)).toEqual([{ text: "-13.700 TND", rtl: false }]);
    expect(logicalRuns("1,234.567 TND", true)).toEqual([{ text: "1,234.567 TND", rtl: false }]);
  });

  it("reverses Arabic runs and keeps Latin words and numbers in reading order", () => {
    // Visual (left-to-right drawing) order of "إيراد POS الأصلي".
    expect(visual("إيراد POS الأصلي")).toBe("يلصألا |POS| داريإ");
    // A date: day, month, year, time — each number keeps its own digits in order.
    expect(visual("9 ديسمبر 2026، 05:32 ص")).toBe("ص |05:32| ،|2026| ربمسيد |9");
    // Percentages stay with their number, also with a space ("0 %").
    expect(visual("0 %")).toBe("0 %");
    // Page counters keep their order next to Arabic text.
    expect(visual("الصفحة 1 / 3")).toBe("1 / 3| ةحفصلا");
    expect(visual("ضريبة 19% على 7.300 TND")).toBe("TND| |7.300| ىلع |19%| ةبيرض");
    // Latin product names with digits stay intact.
    expect(visual("QA Couscous 19%")).toBe("QA Couscous 19%");
  });

  it("mirrors brackets inside Arabic runs", () => {
    expect(visual("(كما سُجّل)")).toBe(")لّجُس امك(".replace(/[()]/g, (c) => (c === "(" ? ")" : "(")));
  });

  it("draws Arabic script with the Arabic font and other symbols with the Latin font", () => {
    const segments = fontSegments(visualRuns("المبلغ: 21.300 TND (نقداً)", true, identity));
    for (const segment of segments) {
      if (/[؀-ۿ]/.test(segment.text)) expect(segment.arabicFont).toBe(true);
      if (/[A-Z()%]/.test(segment.text)) expect(segment.arabicFont).toBe(false);
    }
    // Inside an Arabic sentence the number and the code are separate runs (Unicode bidi),
    // both drawn with the Latin font; a standalone amount cell stays one run (see above).
    expect(segments.some((s) => s.text.includes("21.300") && !s.arabicFont)).toBe(true);
    expect(segments.some((s) => s.text.includes("TND") && !s.arabicFont)).toBe(true);
  });
});

describe("Arabic PDF text normalisation", () => {
  it("removes bidi marks and shows the ISO currency code with unchanged digits", () => {
    const locale = "ar-SA-u-nu-latn";
    const symbols = arabicCurrencySymbols(locale, "TND");
    const negative = normalizeArabicPdfText(formatDocumentMoney(-13700, "TND", locale), "TND", symbols);
    const positive = normalizeArabicPdfText(formatDocumentMoney(2130, "TND", locale), "TND", symbols);
    expect(negative).not.toMatch(/[‎‏؜]/);
    expect(negative).toMatch(/^-13[.,]700 TND$/);
    expect(positive).toMatch(/^2[.,]130 TND$/);
  });
});

describe("CaistyPdfDocument in Arabic", () => {
  const rows: Array<[string, string]> = [
    ["إيراد POS الأصلي", "21.300 TND"],
    ["استردادات POS مؤكدة", "-14.000 TND"],
  ];

  it("embeds Noto Sans Arabic and keeps amounts as readable left-to-right strings", () => {
    const pdf = new CaistyPdfDocument({ locale: "ar-SA-u-nu-latn", currency: "TND" });
    expect(pdf.rtl).toBe(true);
    pdf.drawBrandHeader("Caisty Cloud", "تقرير الأعمال");
    pdf.drawKeyValueRows(rows);
    pdf.drawTable({
      head: ["المنتج", "الكمية", "الإجمالي"],
      body: [["QA Couscous 19%", "1", "‏-7.000 د.ت.‏"]],
      columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
    });
    pdf.setFooterLabels({ generatedBy: "أنشأه Caisty Cloud", website: "www.caisty.com" });
    const out = pdf.output();
    expect(out).toContain("/BaseFont /NotoSansArabic");
    const strings = latinStrings(out);
    expect(strings).toContain("21.300 TND");
    expect(strings).toContain("-14.000 TND");
    // The Arabic currency symbol from Intl is printed as the ISO code.
    expect(strings).toContain("-7.000 TND");
    expect(strings).toContain("QA Couscous 19%");
    expect(strings).toContain("1 / 1");
    // No Latin-font string carries Arabic letters (they would print as garbage).
    expect(strings.some((s) => /[؀-ۿ]/.test(s))).toBe(false);
  });

  it("lays the first table column out on the right", () => {
    const pdf = new CaistyPdfDocument({ locale: "ar", currency: "TND" });
    const widths = pdf.drawTable({ head: ["أ", "ب"], body: [["قصير", "21.300 TND"]] });
    expect(widths).toHaveLength(2);
    const out = pdf.output();
    const amountX = /([\d.]+) [\d.]+ Td\s*\(21\.300 TND\)/.exec(out);
    expect(amountX).not.toBeNull();
    // Arabic cells are glyph-encoded hex strings; the first column ("قصير") is drawn to the
    // right of the second (amount) column.
    const arabicX = [...out.matchAll(/([\d.]+) [\d.]+ Td\s*<[0-9a-fA-F]+> Tj/g)].map((m) =>
      Number(m[1]),
    );
    expect(arabicX.length).toBeGreaterThan(0);
    expect(Math.max(...arabicX)).toBeGreaterThan(Number(amountX![1]));
  });

  it("leaves English, German and French documents without the Arabic font", () => {
    for (const locale of ["en-GB-u-nu-latn", "de-DE-u-nu-latn", "fr-FR-u-nu-latn"]) {
      const pdf = new CaistyPdfDocument({ locale, currency: "TND" });
      expect(pdf.rtl).toBe(false);
      pdf.drawKeyValueRows([["Original POS revenue", "TND 21.300"]]);
      const out = pdf.output();
      expect(out).not.toContain("NotoSansArabic");
      expect(latinStrings(out)).toContain("TND 21.300");
    }
  });
});
