/**
 * REPORTS.PDF.LAYOUT.1 — column layout for PDF tables.
 *
 * Pure helpers (no jsPDF import): given the measured single-line width of every cell, choose
 * column widths whose sum never exceeds the printable width, and wrap cell text so that no
 * character is ever dropped. Numbers and identities are only re-flowed (line breaks), never
 * changed.
 */

export type ColumnMeasure = {
  /** Width of the widest cell on a single line (text only, without padding). */
  natural: number;
  /** Width of the widest unbreakable word (text only, without padding). */
  longestWord: number;
  /** Right-aligned (numeric) column: kept on one line whenever possible. */
  numeric: boolean;
};

/** Smallest width a shrunken column may get (mm, including padding). */
export const MIN_COLUMN_WIDTH_MM = 9;

/**
 * Column widths (mm, including padding) that sum to exactly `available` (when a layout exists).
 *
 * - Everything fits on one line: columns keep their natural width and the surplus is spread
 *   proportionally, so a table always spans the content width.
 * - Otherwise numeric columns keep their natural width, other columns shrink down to their
 *   longest word and the remaining space is shared fairly (water-filling), so long text wraps
 *   instead of pushing columns off the page.
 */
export function computeColumnWidths(
  columns: ColumnMeasure[],
  available: number,
  padding: number,
): number[] {
  const n = columns.length;
  if (n === 0) return [];

  const natural = columns.map((c) => Math.max(c.natural + padding, MIN_COLUMN_WIDTH_MM));
  const minimum = columns.map((c, i) => {
    const floor = c.numeric ? c.natural : c.longestWord;
    return Math.min(natural[i]!, Math.max(floor + padding, MIN_COLUMN_WIDTH_MM));
  });

  const sumNatural = sum(natural);
  if (sumNatural <= available) {
    const extra = available - sumNatural;
    return natural.map((w) => w + (extra * w) / sumNatural);
  }

  const sumMin = sum(minimum);
  if (sumMin >= available) {
    // Even the minimum layout is too wide: scale it down uniformly (words are hard-broken).
    const scale = available / sumMin;
    return minimum.map((w) => Math.max(w * scale, 1));
  }

  // Water-filling: every column starts at its minimum; the spare width is handed out in
  // equal slices to the columns that still want more, until all are satisfied or it runs out.
  const widths = [...minimum];
  let spare = available - sumMin;
  let hungry = widths.map((_, i) => i).filter((i) => widths[i]! < natural[i]! - 1e-9);
  while (spare > 1e-9 && hungry.length > 0) {
    const slice = spare / hungry.length;
    let used = 0;
    const next: number[] = [];
    for (const i of hungry) {
      const room = natural[i]! - widths[i]!;
      const give = Math.min(room, slice);
      widths[i]! += give;
      used += give;
      if (natural[i]! - widths[i]! > 1e-9) next.push(i);
    }
    spare -= used;
    hungry = next;
    if (used <= 1e-12) break;
  }
  // Rounding dust: give it to the widest column so the total is exactly `available`.
  const rest = available - sum(widths);
  if (Math.abs(rest) > 1e-9) {
    let widest = 0;
    widths.forEach((w, i) => {
      if (w > widths[widest]!) widest = i;
    });
    widths[widest]! += rest;
  }
  return widths;
}

/**
 * Lossless wrap: splits on spaces, hard-breaks a single token wider than `maxWidth` by
 * character. Joining the result (ignoring the break points) always reproduces `text`.
 */
export function wrapCellText(
  text: string,
  maxWidth: number,
  measure: (value: string) => number,
): string[] {
  const out: string[] = [];
  for (const paragraph of String(text ?? "").split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      if (!word) continue;
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        out.push(line);
        line = "";
      }
      if (measure(word) <= maxWidth) {
        line = word;
        continue;
      }
      let piece = "";
      for (const ch of Array.from(word)) {
        if (piece && measure(piece + ch) > maxWidth) {
          out.push(piece);
          piece = ch;
        } else {
          piece += ch;
        }
      }
      line = piece;
    }
    out.push(line);
  }
  return out.length ? out : [""];
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
