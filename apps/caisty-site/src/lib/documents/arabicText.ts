/**
 * REPORTS.PDF.ARABIC.1 — Arabic text for jsPDF.
 *
 * jsPDF draws a string with one font and in the order given. Noto Sans Arabic has Arabic
 * letters (and their contextual presentation forms) but no Latin letters, so mixed text
 * ("عدد إيصالات POS", "QA Couscous 19%", "-13,700 TND") is split into runs:
 *
 *  - Arabic runs: contextually shaped (jsPDF `processArabic` → presentation forms) in
 *    logical order, then reversed into visual order and drawn with Noto Sans Arabic;
 *  - Latin / number runs: kept in their logical order (numbers, decimals, signs and
 *    currency codes never change order) and drawn with the Latin font.
 *
 * The runs of a right-to-left paragraph are laid out right to left (simplified Unicode
 * bidi: strong Arabic / strong Latin / numbers, neutrals take the direction of their
 * neighbours or the paragraph). Bidi control marks from Intl formatting are removed.
 */
import type { jsPDF } from "jspdf";

export const ARABIC_FONT_FAMILY = "NotoSansArabic";

const BIDI_CONTROLS = /[‎‏؜‪-‮⁦-⁩]/g;
const ARABIC_RE = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;

export function hasArabic(text: string): boolean {
  return ARABIC_RE.test(text);
}

export function stripBidiControls(text: string): string {
  return text.replace(BIDI_CONTROLS, "");
}

type CharClass = "R" | "L" | "D" | "N";

function classify(ch: string): CharClass {
  const c = ch.codePointAt(0) ?? 0;
  if ((c >= 0x30 && c <= 0x39) || (c >= 0x660 && c <= 0x669) || (c >= 0x6f0 && c <= 0x6f9)) return "D";
  if (
    (c >= 0x600 && c <= 0x6ff) ||
    (c >= 0x750 && c <= 0x77f) ||
    (c >= 0x8a0 && c <= 0x8ff) ||
    (c >= 0xfb50 && c <= 0xfdff) ||
    (c >= 0xfe70 && c <= 0xfeff)
  ) {
    // Arabic punctuation that behaves as a neutral separator.
    if (c === 0x60c || c === 0x61b || c === 0x61f || c === 0x66a || c === 0x66b || c === 0x66c) return "N";
    return "R";
  }
  if (/\p{L}/u.test(ch)) return "L";
  return "N";
}

export type BidiRun = { text: string; rtl: boolean };

/** Runs in logical order; `rtl` runs are Arabic, the others Latin text or numbers. */
export function logicalRuns(input: string, paragraphRtl: boolean): BidiRun[] {
  const chars = Array.from(input);
  const types = chars.map(classify);
  // Numbers: separators between digits, a sign before a digit and % after one join the number.
  for (let i = 0; i < chars.length; i += 1) {
    if (types[i] !== "N") continue;
    const ch = chars[i]!;
    const prev = types[i - 1];
    const next = types[i + 1];
    if ((ch === "," || ch === "." || ch === ":" || ch === "/" || ch === "'" || ch === " " || ch === " ") && prev === "D" && next === "D") {
      types[i] = "D";
    } else if ((ch === "-" || ch === "+" || ch === "−") && next === "D") {
      types[i] = "D";
    } else if ((ch === "%" || ch === "٪") && prev === "D") {
      types[i] = "D";
    } else if (
      (ch === " " || ch === " " || ch === " ") &&
      prev === "D" &&
      (chars[i + 1] === "%" || chars[i + 1] === "٪")
    ) {
      // "19 %": the space and the percent sign stay with the number.
      types[i] = "D";
    }
  }
  // "1 / 3" (page counters, ratios) stays one number.
  for (let i = 2; i < chars.length - 2; i += 1) {
    const isSpace = (c: string | undefined) => c === " " || c === " " || c === " ";
    if (chars[i] === "/" && isSpace(chars[i - 1]) && isSpace(chars[i + 1]) && types[i - 2] === "D" && types[i + 2] === "D") {
      types[i - 1] = "D";
      types[i] = "D";
      types[i + 1] = "D";
    }
  }
  // Numbers (Unicode bidi W7 / N1): a number after Latin text — or, at the start, before
  // Latin text ("21.300 TND") — is Latin ("l"); otherwise it is a left-to-right number
  // inside right-to-left text ("n"), which neighbours treat as right-to-left.
  const letterBefore: Array<CharClass | null> = new Array(chars.length).fill(null);
  let lastLetter: CharClass | null = null;
  for (let i = 0; i < chars.length; i += 1) {
    letterBefore[i] = lastLetter;
    if (types[i] === "R" || types[i] === "L") lastLetter = types[i]!;
  }
  const letterAfter: Array<CharClass | null> = new Array(chars.length).fill(null);
  lastLetter = null;
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    letterAfter[i] = lastLetter;
    if (types[i] === "R" || types[i] === "L") lastLetter = types[i]!;
  }
  const level: Array<"r" | "l" | "n" | null> = types.map((t, i) => {
    if (t === "R") return "r";
    if (t === "L") return "l";
    if (t === "D") {
      const context = letterBefore[i] ?? letterAfter[i] ?? (paragraphRtl ? "R" : "L");
      return context === "L" ? "l" : "n";
    }
    return null;
  });
  const asStrong = (v: "r" | "l" | "n" | null) => (v === "n" ? "r" : v);
  const resolved: Array<"r" | "l" | "n"> = new Array(chars.length);
  for (let i = 0; i < chars.length; i += 1) {
    const own = level[i];
    if (own) {
      resolved[i] = own;
      continue;
    }
    let before: "r" | "l" | null = null;
    for (let j = i - 1; j >= 0; j -= 1) if (level[j]) { before = asStrong(level[j]!); break; }
    let after: "r" | "l" | null = null;
    for (let j = i + 1; j < chars.length; j += 1) if (level[j]) { after = asStrong(level[j]!); break; }
    resolved[i] = before && before === after ? before : paragraphRtl ? "r" : "l";
  }
  const runs: Array<BidiRun & { kind: "r" | "l" | "n" }> = [];
  for (let i = 0; i < chars.length; i += 1) {
    const kind = resolved[i]!;
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.text += chars[i];
    else runs.push({ text: chars[i]!, rtl: kind === "r", kind });
  }
  return runs.map(({ text, rtl }) => ({ text, rtl }));
}

const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<", "«": "»", "»": "«" };

/** Runs in visual (left-to-right drawing) order, Arabic runs shaped and reversed. */
export function visualRuns(
  input: string,
  paragraphRtl: boolean,
  shape: (text: string) => string,
): BidiRun[] {
  const runs = logicalRuns(input, paragraphRtl).map((run) =>
    run.rtl
      ? {
          rtl: true,
          text: Array.from(shape(run.text))
            .reverse()
            .map((ch) => MIRROR[ch] ?? ch)
            .join(""),
        }
      : run,
  );
  if (!paragraphRtl) return runs;
  return runs.reverse();
}

export type RichTextStyle = {
  /** Latin font family (e.g. helvetica). */
  latinFont: string;
  style: "normal" | "bold";
  paragraphRtl: boolean;
};

type ArabicCapableDoc = jsPDF & { processArabic?: (text: string) => string };

function shaper(doc: jsPDF): (text: string) => string {
  const fn = (doc as ArabicCapableDoc).processArabic;
  return typeof fn === "function" ? (text) => fn.call(doc, text) : (text) => text;
}

/** Characters outside Arabic script that Noto Sans Arabic also has (others use the Latin font). */
const ARABIC_FONT_EXTRA = new Set(Array.from("  !,-.:0123456789"));

/** A drawing segment: text in visual order and the font it is drawn with. */
export type FontSegment = { text: string; arabicFont: boolean };

/** Split visual runs into font segments: Arabic script in Noto Sans Arabic, the rest in Latin. */
export function fontSegments(runs: BidiRun[]): FontSegment[] {
  const segments: FontSegment[] = [];
  for (const run of runs) {
    for (const ch of Array.from(run.text)) {
      const arabicFont = ARABIC_RE.test(ch) || (run.rtl && ARABIC_FONT_EXTRA.has(ch));
      const last = segments[segments.length - 1];
      if (last && last.arabicFont === arabicFont) last.text += ch;
      else segments.push({ text: ch, arabicFont });
    }
  }
  return segments;
}

function segmentWidth(doc: jsPDF, segment: FontSegment, style: RichTextStyle): number {
  doc.setFont(segment.arabicFont ? ARABIC_FONT_FAMILY : style.latinFont, style.style);
  return doc.getTextWidth(segment.text);
}

function layoutSegments(doc: jsPDF, text: string, style: RichTextStyle): FontSegment[] {
  return fontSegments(visualRuns(stripBidiControls(text), style.paragraphRtl, shaper(doc)));
}

export function measureRichText(doc: jsPDF, text: string, style: RichTextStyle): number {
  const width = layoutSegments(doc, text, style).reduce(
    (total, segment) => total + segmentWidth(doc, segment, style),
    0,
  );
  doc.setFont(style.latinFont, style.style);
  return width;
}

/** Draw one line. `x` is the left edge (align left), right edge (right) or centre. */
export function drawRichText(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  style: RichTextStyle & { align: "left" | "right" | "center"; baseline?: "alphabetic" | "top" },
): void {
  const segments = layoutSegments(doc, text, style);
  const widths = segments.map((segment) => segmentWidth(doc, segment, style));
  const total = widths.reduce((a, b) => a + b, 0);
  let cursor = style.align === "right" ? x - total : style.align === "center" ? x - total / 2 : x;
  segments.forEach((segment, i) => {
    doc.setFont(segment.arabicFont ? ARABIC_FONT_FAMILY : style.latinFont, style.style);
    // The segment is already in visual order: jsPDF must not reorder it again.
    doc.text(segment.text, cursor, y, {
      baseline: style.baseline ?? "alphabetic",
      isInputVisual: true,
      isOutputVisual: true,
    } as never);
    cursor += widths[i]!;
  });
  doc.setFont(style.latinFont, style.style);
}

/** Register Noto Sans Arabic (base64 TrueType) once per document. */
export function registerArabicFont(doc: jsPDF, fonts: { regular: string; bold: string }): void {
  const list = doc.getFontList() as Record<string, string[]>;
  if (list[ARABIC_FONT_FAMILY]) return;
  doc.addFileToVFS("NotoSansArabic-Regular.ttf", fonts.regular);
  doc.addFont("NotoSansArabic-Regular.ttf", ARABIC_FONT_FAMILY, "normal");
  doc.addFileToVFS("NotoSansArabic-Bold.ttf", fonts.bold);
  doc.addFont("NotoSansArabic-Bold.ttf", ARABIC_FONT_FAMILY, "bold");
}

/**
 * Arabic-locale PDF text: remove bidi marks and show the ISO currency code instead of the
 * Arabic currency symbol ("‏-13,700 د.ت.‏" → "-13,700 TND"), so amounts keep their order.
 */
export function arabicCurrencySymbols(locale: string, currency: string): string[] {
  if (!currency) return [];
  const symbols = new Set<string>();
  for (const display of ["symbol", "narrowSymbol"] as const) {
    try {
      const part = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: display })
        .formatToParts(1)
        .find((p) => p.type === "currency")?.value;
      if (part && part !== currency) symbols.add(stripBidiControls(part).trim());
    } catch {
      /* unknown currency or locale */
    }
  }
  return [...symbols].filter(Boolean).sort((a, b) => b.length - a.length);
}

export function normalizeArabicPdfText(text: string, currency: string, symbols: string[]): string {
  let out = stripBidiControls(text).replace(/ /g, " ");
  for (const symbol of symbols) {
    if (out.includes(symbol)) out = out.split(symbol).join(currency);
  }
  return out;
}
