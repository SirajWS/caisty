import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

import {
  arabicCurrencySymbols,
  drawRichText,
  measureRichText,
  normalizeArabicPdfText,
  registerArabicFont,
} from "./arabicText";
import { CAISTY_DOCUMENT_BRAND } from "./branding";
import { NOTO_SANS_ARABIC } from "./fonts/notoSansArabic";
import { formatDocumentDateTime } from "./formatters";
import { computeColumnWidths, wrapCellText } from "./tableLayout";
import type { ColumnMeasure } from "./tableLayout";
import type { DocumentMeta } from "./types";

type Rgb = [number, number, number];

function toRgb(color: readonly [number, number, number]): Rgb {
  return [color[0], color[1], color[2]];
}

type KeyValueRow = [label: string, value: string];

/** Horizontal cell padding used by `drawTable` (mm, each side). */
const TABLE_CELL_PADDING_X = 2;
/** Keep tables a hair narrower than the content box so borders never touch the margin. */
const TABLE_WIDTH_SAFETY = 0.2;
/** Slack when wrapping so a line never lands exactly on the cell edge. */
const TABLE_WRAP_SAFETY = 0.4;

const NUMERIC_CELL_RE =
  /^(?:[A-Za-z]{3}\s?|[$€£]\s?)?[+\-\u2212(]?\d[\d.,'\u2019\s\u00a0\u202f]*\)?(?:\s?(?:[A-Za-z]{3}|[$€£%]))?$/;

/** A column of amounts/quantities (empty cells and dashes allowed): never wrapped mid-figure. */
function isNumericColumn(values: string[]): boolean {
  const filled = values.map((v) => v.trim()).filter((v) => v && v !== "—" && v !== "-");
  if (filled.length === 0) return false;
  return filled.every((v) => v.length <= 28 && NUMERIC_CELL_RE.test(v));
}

type TableSection = {
  head: string[];
  body: string[][];
  emptyMessage?: string;
  columnStyles?: Record<
    number,
    {
      cellWidth?: number | "auto" | "wrap";
      halign?: "left" | "center" | "right";
      overflow?: "linebreak" | "ellipsize" | "visible" | "hidden";
    }
  >;
  /** Reserve vertical space before starting the table (title already drawn). */
  minReserve?: number;
};

export class CaistyPdfDocument {
  readonly doc: jsPDF;
  private cursorY: number;
  private readonly pageWidth: number;
  private readonly contentWidth: number;
  private readonly marginLeft: number;
  private readonly marginRight: number;
  private readonly footerY: number;
  private footerLabels: { generatedBy: string; website: string } | null = null;
  /** REPORTS.PDF.ARABIC.1 — Arabic documents: embedded Noto Sans Arabic, right-to-left layout. */
  readonly rtl: boolean;
  private readonly currencyCode: string;
  private readonly currencySymbols: string[];
  private textStyle: "normal" | "bold" = "normal";

  constructor(options?: {
    orientation?: "portrait" | "landscape";
    /** Document locale; an Arabic locale switches on the Arabic font and RTL layout. */
    locale?: string;
    currency?: string;
  }) {
    const { page, font } = CAISTY_DOCUMENT_BRAND;
    const orientation = options?.orientation || page.orientation;
    this.doc = new jsPDF({
      orientation,
      unit: page.unit,
      format: page.format,
    });
    this.pageWidth = this.doc.internal.pageSize.getWidth();
    this.marginLeft = page.marginLeft;
    this.marginRight = page.marginRight;
    this.contentWidth =
      this.pageWidth - page.marginLeft - page.marginRight;
    this.footerY =
      this.doc.internal.pageSize.getHeight() - page.marginBottom;
    this.cursorY = page.marginTop;
    this.doc.setFont(font.family, "normal");
    this.rtl = /^ar(?:[-_]|$)/i.test(options?.locale ?? "");
    this.currencyCode = (options?.currency ?? "").trim().toUpperCase();
    this.currencySymbols = this.rtl
      ? arabicCurrencySymbols(options?.locale ?? "ar", this.currencyCode)
      : [];
    if (this.rtl) registerArabicFont(this.doc, NOTO_SANS_ARABIC);
  }

  /** Text as printed: Arabic documents drop bidi marks and use the ISO currency code. */
  private printable(text: string): string {
    return this.rtl
      ? normalizeArabicPdfText(text, this.currencyCode, this.currencySymbols)
      : text;
  }

  /** Width in mm of one line in the current font size / style. */
  private measure(text: string): number {
    if (!this.rtl) return this.doc.getTextWidth(text);
    return measureRichText(this.doc, this.printable(text), {
      latinFont: CAISTY_DOCUMENT_BRAND.font.family,
      style: this.textStyle,
      paragraphRtl: true,
    });
  }

  /**
   * Draw text at a left-to-right position. Arabic documents mirror the position (left edge
   * becomes right edge) unless `mirror` is false, and draw mixed Arabic / Latin runs.
   */
  private drawText(
    text: string | string[],
    x: number,
    y: number,
    options?: {
      align?: "left" | "right" | "center";
      maxWidth?: number;
      mirror?: boolean;
      /** Left-to-right text (e.g. "1 / 3") inside an Arabic document. */
      ltr?: boolean;
    },
  ): void {
    if (!this.rtl) {
      if (options?.align || options?.maxWidth !== undefined) {
        this.doc.text(text, x, y, {
          ...(options.align && options.align !== "left" ? { align: options.align } : {}),
          ...(options.maxWidth !== undefined ? { maxWidth: options.maxWidth } : {}),
        });
      } else {
        this.doc.text(text, x, y);
      }
      return;
    }
    const mirror = options?.mirror !== false;
    const align = options?.align ?? "left";
    const drawX = mirror ? this.pageWidth - x : x;
    const drawAlign = mirror
      ? align === "left"
        ? "right"
        : align === "right"
          ? "left"
          : "center"
      : align;
    const lines = Array.isArray(text) ? text : [text];
    const lineHeight =
      (this.doc.getFontSize() * this.doc.getLineHeightFactor()) /
      this.doc.internal.scaleFactor;
    lines.forEach((line, index) => {
      drawRichText(this.doc, this.printable(line), drawX, y + index * lineHeight, {
        latinFont: CAISTY_DOCUMENT_BRAND.font.family,
        style: this.textStyle,
        paragraphRtl: !options?.ltr,
        align: drawAlign,
      });
    });
  }

  drawBrandHeader(title: string, subtitle: string): void {
    const { colors, font, page } = CAISTY_DOCUMENT_BRAND;
    this.cursorY = page.marginTop;

    this.fillRect(
      this.marginLeft,
      this.cursorY - 4,
      this.contentWidth,
      1.2,
      colors.orange,
    );
    this.cursorY += 2;

    this.setText(colors.textMuted, font.metaSize);
    this.drawText(CAISTY_DOCUMENT_BRAND.productName, this.marginLeft, this.cursorY);
    this.cursorY += 5;

    this.setText(colors.textDark, font.titleSize, "bold");
    this.drawText(title, this.marginLeft, this.cursorY);
    this.cursorY += 6;

    this.setText(colors.textMuted, font.subtitleSize, "normal");
    this.drawText(subtitle, this.marginLeft, this.cursorY);
    this.cursorY += 8;

    this.drawRule();
  }

  drawMetaBlock(
    meta: DocumentMeta,
    labels: {
      business: string;
      store: string;
      period: string;
      date: string;
      generatedAt: string;
      timezone: string;
      currency: string;
    },
    options?: { includeDate?: boolean },
  ): void {
    const absolutePeriod =
      meta.periodFrom && meta.periodTo
        ? meta.periodFrom === meta.periodTo
          ? meta.periodFrom
          : `${meta.periodFrom} — ${meta.periodTo}`
        : "";
    const rows: KeyValueRow[] = [
      [labels.business, meta.businessName],
      [labels.store, meta.storeName],
    ];
    if (absolutePeriod) {
      const periodLabel = (labels as { reportingPeriod?: string }).reportingPeriod;
      rows.push([periodLabel || "Reporting period", absolutePeriod]);
      if (meta.label?.trim() && meta.label.trim() !== absolutePeriod) {
        const relativeLabel =
          (labels as { periodLabel?: string }).periodLabel || labels.period;
        rows.push([relativeLabel, meta.label]);
      }
    } else {
      rows.push([labels.period, meta.label]);
    }

    if (options?.includeDate) {
      rows.push([
        labels.date,
        formatDocumentDateTime(meta.generatedAt, meta.locale, meta.timezone).split(
          /[,،]/,
        )[0]?.trim() ?? "",
      ]);
    }

    rows.push(
      [
        labels.generatedAt,
        formatDocumentDateTime(meta.generatedAt, meta.locale, meta.timezone),
      ],
      [labels.timezone, meta.timezone],
      [labels.currency, meta.currency],
    );

    const extended = labels as {
      reportingSource?: string;
      reportingScope?: string;
    };
    if (meta.reportingSource && extended.reportingSource) {
      rows.push([extended.reportingSource, meta.reportingSource]);
    }
    if (meta.reportingScope && extended.reportingScope) {
      rows.push([extended.reportingScope, meta.reportingScope]);
    }

    this.drawKeyValuePanel(rows);
  }

  drawSectionTitle(title: string, options?: { reserve?: number }): void {
    const { colors, font } = CAISTY_DOCUMENT_BRAND;
    // Keep section title with following content (small tables / first rows).
    this.ensureSpace(options?.reserve ?? 28);
    this.setText(colors.textDark, font.sectionSize, "bold");
    this.drawText(title.toUpperCase(), this.marginLeft, this.cursorY);
    this.cursorY += 2;
    this.fillRect(
      this.rtl ? this.pageWidth - this.marginRight - 28 : this.marginLeft,
      this.cursorY,
      28,
      0.8,
      colors.orange,
    );
    this.cursorY += 6;
  }

  drawKeyValueRows(rows: KeyValueRow[]): void {
    this.drawKeyValuePanel(rows);
  }

  drawMutedNote(text: string): void {
    const { colors, font } = CAISTY_DOCUMENT_BRAND;
    this.ensureSpace(8);
    this.setText(colors.textMuted, font.metaSize, "normal");
    const lines: string[] = this.rtl
      ? wrapCellText(text, this.contentWidth, (v) => this.measure(v))
      : this.doc.splitTextToSize(text, this.contentWidth);
    this.drawText(lines, this.marginLeft, this.cursorY);
    this.cursorY += Math.max(lines.length, 1) * 4 + 4;
  }

  addPage(): void {
    this.doc.addPage();
    this.cursorY = CAISTY_DOCUMENT_BRAND.page.marginTop;
  }

  /** Compact bar chart for executive reports (values in minor currency units). */
  drawBarChart(
    points: Array<{ label: string; value: number; displayValue?: string }>,
  ): void {
    const { colors, font } = CAISTY_DOCUMENT_BRAND;
    if (!points.length) return;

    const chartHeight = 42;
    const labelHeight = 10;
    const maxBars = 24;
    const bars = points.length > maxBars ? points.slice(0, maxBars) : points;
    this.ensureSpace(chartHeight + labelHeight + 8);

    const maxValue = Math.max(...bars.map((point) => point.value), 1);
    const gap = bars.length > 16 ? 0.6 : 1.2;
    const barWidth = Math.max(
      (this.contentWidth - gap * (bars.length - 1)) / bars.length,
      1.5,
    );

    let x = this.marginLeft;
    const baseY = this.cursorY + chartHeight;

    this.strokeRect(
      this.marginLeft,
      this.cursorY,
      this.contentWidth,
      chartHeight,
      colors.border,
    );

    for (const point of bars) {
      const height =
        point.value > 0
          ? Math.max((point.value / maxValue) * (chartHeight - 4), 1.5)
          : 0;
      if (height > 0) {
        this.fillRect(
          x,
          baseY - height,
          barWidth,
          height,
          colors.orange,
        );
      }
      x += barWidth + gap;
    }

    this.cursorY = baseY + 4;

    // Sparse x labels to avoid clutter
    const step = bars.length <= 8 ? 1 : Math.ceil(bars.length / 8);
    this.setText(colors.textMuted, font.footerSize, "normal");
    for (let i = 0; i < bars.length; i += step) {
      const labelX =
        this.marginLeft + i * (barWidth + gap) + barWidth / 2;
      // The time axis stays left-to-right in every language.
      this.drawText(bars[i]!.label, labelX, this.cursorY + 3, {
        align: "center",
        maxWidth: barWidth + gap * 2,
        mirror: false,
      });
    }
    this.cursorY += labelHeight;
  }

  /**
   * REPORTS.PDF.LAYOUT.1 — widths (mm) that fit the printable width and cell text wrapped
   * without losing a character. Exposed for tests; `drawTable` uses it for every table.
   */
  layoutTable(section: Pick<TableSection, "head" | "body" | "columnStyles">): {
    widths: number[];
    head: string[];
    body: string[][];
  } {
    const { font } = CAISTY_DOCUMENT_BRAND;
    const columnCount = Math.max(
      section.head.length,
      ...section.body.map((row) => row.length),
    );
    const padding = TABLE_CELL_PADDING_X * 2;
    const measureHead = (value: string) => {
      this.setText(CAISTY_DOCUMENT_BRAND.colors.textDark, font.metaSize, "bold");
      return this.measure(value);
    };
    const measureBody = (value: string) => {
      this.setText(CAISTY_DOCUMENT_BRAND.colors.textDark, font.bodySize, "normal");
      return this.measure(value);
    };

    const measures: ColumnMeasure[] = [];
    for (let c = 0; c < columnCount; c += 1) {
      let natural = 0;
      let longestWord = 0;
      const cells: Array<[string, (v: string) => number]> = [
        [section.head[c] ?? "", measureHead],
        ...section.body.map((row): [string, (v: string) => number] => [
          row[c] ?? "",
          measureBody,
        ]),
      ];
      const bodyValues: string[] = [];
      for (const [value, measure] of cells) {
        for (const line of String(value).split("\n")) {
          natural = Math.max(natural, measure(line));
          for (const word of line.split(" ")) {
            if (word) longestWord = Math.max(longestWord, measure(word));
          }
        }
      }
      for (const row of section.body) bodyValues.push(row[c] ?? "");
      const numeric =
        section.columnStyles?.[c]?.halign === "right" || isNumericColumn(bodyValues);
      measures.push({ natural, longestWord, numeric });
    }

    const available = this.contentWidth - TABLE_WIDTH_SAFETY;
    const widths = computeColumnWidths(
      measures,
      available,
      padding + TABLE_WRAP_SAFETY,
    );

    const wrap = (value: string, width: number, measure: (v: string) => number) =>
      wrapCellText(value, Math.max(width - padding - TABLE_WRAP_SAFETY, 1), measure).join(
        "\n",
      );
    return {
      widths,
      head: section.head.map((value, c) => wrap(value, widths[c] ?? 0, measureHead)),
      body: section.body.map((row) =>
        row.map((value, c) => wrap(value, widths[c] ?? 0, measureBody)),
      ),
    };
  }

  /** Returns the column widths (mm) used, or an empty list when the table has no rows. */
  drawTable(section: TableSection): number[] {
    const { colors, font } = CAISTY_DOCUMENT_BRAND;

    if (!section.body.length) {
      if (section.emptyMessage) {
        this.ensureSpace(8);
        this.setText(colors.textMuted, font.bodySize, "normal");
        this.drawText(section.emptyMessage, this.marginLeft, this.cursorY);
        this.cursorY += 8;
      }
      return [];
    }

    this.ensureSpace(section.minReserve ?? 22);
    const layout = this.layoutTable(section);
    const columnCount = layout.widths.length;
    // RTL: the first column is drawn on the right and alignments are mirrored.
    const source = (index: number) => (this.rtl ? columnCount - 1 - index : index);
    const drawWidths = layout.widths.map((_, index) => layout.widths[source(index)] ?? 0);
    const drawHead = this.rtl ? [...layout.head].reverse() : layout.head;
    const drawBody = this.rtl ? layout.body.map((row) => [...row].reverse()) : layout.body;
    const columnStyles: NonNullable<TableSection["columnStyles"]> = {};
    drawWidths.forEach((width, index) => {
      const hint = section.columnStyles?.[source(index)];
      const halign = this.rtl
        ? hint?.halign === "right"
          ? "left"
          : hint?.halign === "center"
            ? "center"
            : "right"
        : hint?.halign;
      columnStyles[index] = {
        halign,
        // RTL cells are pre-wrapped with the Arabic-aware measure and drawn by didDrawCell.
        overflow: this.rtl ? "visible" : "linebreak",
        cellWidth: width,
      };
    });
    const rtlCellLines = new WeakMap<object, string[]>();

    autoTable(this.doc, {
      startY: this.cursorY,
      margin: { left: this.marginLeft, right: this.marginRight },
      // REPORTS.PDF.LAYOUT.2 — the table is exactly as wide as its fixed columns (0.2 mm
      // inside the content box), so autotable never reports width it could not fill.
      tableWidth: layout.widths.reduce((total, width) => total + width, 0),
      head: [drawHead],
      body: drawBody,
      theme: "plain",
      showHead: "everyPage",
      styles: {
        font: font.family,
        fontSize: font.bodySize,
        textColor: toRgb(colors.textDark),
        cellPadding: { top: 2.2, right: 2, bottom: 2.2, left: 2 },
        lineColor: toRgb(colors.border),
        lineWidth: 0.1,
        overflow: "linebreak",
      },
      headStyles: {
        fillColor: toRgb(colors.surface),
        textColor: toRgb(colors.textMuted),
        fontStyle: "bold",
        fontSize: font.metaSize,
        overflow: this.rtl ? "visible" : "linebreak",
      },
      columnStyles,
      ...(this.rtl
        ? {
            willDrawCell: (data: { cell: { text: string[] } }) => {
              rtlCellLines.set(data.cell, data.cell.text);
              data.cell.text = [""];
            },
            didDrawCell: (data: {
              cell: {
                styles: { fontSize: number; fontStyle: string; halign: string };
                getTextPos: () => { x: number; y: number };
              };
            }) => {
              const lines = rtlCellLines.get(data.cell) ?? [];
              const { styles } = data.cell;
              const k = this.doc.internal.scaleFactor;
              const fontSize = styles.fontSize / k;
              const lineHeight = fontSize * this.doc.getLineHeightFactor();
              const pos = data.cell.getTextPos();
              // Same baseline as jspdf-autotable's own text (top-aligned cells).
              let y = pos.y + fontSize * (2 - 1.15);
              const style = styles.fontStyle === "bold" ? "bold" : "normal";
              for (const line of lines) {
                drawRichText(this.doc, this.printable(line), pos.x, y, {
                  latinFont: CAISTY_DOCUMENT_BRAND.font.family,
                  style,
                  paragraphRtl: true,
                  align: styles.halign === "left" ? "left" : styles.halign === "center" ? "center" : "right",
                });
                y += lineHeight;
              }
            },
          }
        : {}),
      alternateRowStyles: {
        fillColor: toRgb(colors.white),
      },
      bodyStyles: {
        fillColor: toRgb(colors.white),
      },
      didDrawPage: () => {
        this.cursorY = this.doc.lastAutoTable?.finalY ?? this.cursorY;
      },
    });

    this.cursorY = (this.doc.lastAutoTable?.finalY ?? this.cursorY) + 6;
    return layout.widths;
  }

  /** Raster image (PNG / JPEG data URL); silently skipped when unsupported. */
  drawImage(dataUrl: string, widthMm: number, heightMm: number): void {
    const match = /^data:image\/(png|jpeg);base64,/.exec(dataUrl);
    if (!match) return;
    this.ensureSpace(heightMm + 4);
    try {
      this.doc.addImage(dataUrl, match[1] === "png" ? "PNG" : "JPEG", this.marginLeft, this.cursorY, widthMm, heightMm);
      this.cursorY += heightMm + 4;
    } catch {
      // A corrupt image never breaks the document.
    }
  }

  setFooterLabels(labels: { generatedBy: string; website: string }): void {
    this.footerLabels = labels;
  }

  save(filename: string): void {
    this.paintFooters();
    this.doc.save(filename);
  }

  output(): string {
    this.paintFooters();
    return this.doc.output();
  }

  private drawKeyValuePanel(rows: KeyValueRow[]): void {
    const { colors, font } = CAISTY_DOCUMENT_BRAND;

    // REPORTS.PDF.LAYOUT.1: label and value wrap losslessly and every row is as tall as its
    // tallest cell, so a long business / cashier / device name can no longer overlap the
    // next row or run off the page.
    const labelWidth = this.contentWidth * 0.3;
    const valueWidth = this.contentWidth * 0.62;
    const laidOut = rows.map(([label, value]) => {
      this.setText(colors.textMuted, font.metaSize, "bold");
      const labelLines = wrapCellText(label, labelWidth, (v) => this.measure(v));
      this.setText(colors.textDark, font.bodySize, "normal");
      const valueLines = wrapCellText(value, valueWidth, (v) => this.measure(v));
      const lineCount = Math.max(labelLines.length, valueLines.length);
      return { labelLines, valueLines, height: Math.max(5.2, lineCount * 4.2 + 1) };
    });
    const panelHeight = laidOut.reduce((total, row) => total + row.height, 0) + 4;
    this.ensureSpace(Math.min(panelHeight + 6, 120));

    const panelTop = this.cursorY;
    this.fillRect(
      this.marginLeft,
      panelTop,
      this.contentWidth,
      panelHeight,
      colors.surface,
    );
    this.strokeRect(
      this.marginLeft,
      panelTop,
      this.contentWidth,
      panelHeight,
      colors.border,
    );

    let rowY = panelTop + 5;
    for (const row of laidOut) {
      this.setText(colors.textMuted, font.metaSize, "bold");
      this.drawText(row.labelLines, this.marginLeft + 3, rowY);
      this.setText(colors.textDark, font.bodySize, "normal");
      this.drawText(row.valueLines, this.marginLeft + this.contentWidth * 0.34, rowY);
      rowY += row.height;
    }

    this.cursorY = panelTop + panelHeight + 6;
  }

  private ensureSpace(height: number): void {
    const { page } = CAISTY_DOCUMENT_BRAND;
    if (this.cursorY + height <= this.footerY - 6) return;
    this.doc.addPage();
    this.cursorY = page.marginTop;
  }

  private paintFooters(): void {
    if (!this.footerLabels) return;

    const { colors, font } = CAISTY_DOCUMENT_BRAND;
    const totalPages = this.doc.getNumberOfPages();

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      this.doc.setPage(pageNumber);
      const footerY = this.footerY;
      this.drawRule(footerY - 4);
      this.setText(colors.textFaint, font.footerSize, "normal");
      this.drawText(this.footerLabels.generatedBy, this.marginLeft, footerY);
      this.drawText(this.footerLabels.website, this.pageWidth - this.marginRight, footerY, {
        align: "right",
      });
      this.drawText(`${pageNumber} / ${totalPages}`, this.pageWidth / 2, footerY, {
        align: "center",
        mirror: false,
        ltr: true,
      });
    }
  }

  private drawRule(y = this.cursorY): void {
    const { colors } = CAISTY_DOCUMENT_BRAND;
    this.strokeRect(this.marginLeft, y, this.contentWidth, 0, colors.border);
    this.cursorY = y + 4;
  }

  private setText(
    color: readonly [number, number, number],
    size: number,
    style: "normal" | "bold" = "normal",
  ): void {
    const { font } = CAISTY_DOCUMENT_BRAND;
    this.doc.setTextColor(color[0], color[1], color[2]);
    this.textStyle = style;
    this.doc.setFont(font.family, style);
    this.doc.setFontSize(size);
  }

  private fillRect(
    x: number,
    y: number,
    width: number,
    height: number,
    color: readonly [number, number, number],
  ): void {
    this.doc.setFillColor(color[0], color[1], color[2]);
    this.doc.rect(x, y, width, height, "F");
  }

  private strokeRect(
    x: number,
    y: number,
    width: number,
    height: number,
    color: readonly [number, number, number],
  ): void {
    this.doc.setDrawColor(color[0], color[1], color[2]);
    this.doc.setLineWidth(0.2);
    this.doc.rect(x, y, width, height, "S");
  }
}

declare module "jspdf" {
  interface jsPDF {
    lastAutoTable?: {
      finalY: number;
    };
  }
}
