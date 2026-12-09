/**
 * EXPORT.CSV.PRECISION.1 — money cells in CSV exports keep the currency's full
 * precision (TND 18.800, not 18.8). Presentation only: the minor-unit integer
 * is formatted with integer arithmetic, nothing is recalculated.
 */
export function formatMinorAsMajor(
  minor: number | null | undefined,
  precision: number,
): string {
  if (minor == null || !Number.isFinite(minor)) return "";
  const p = Number.isInteger(precision) && precision >= 0 && precision <= 6 ? precision : 3;
  const negative = minor < 0;
  const abs = Math.abs(Math.round(minor));
  if (p === 0) return `${negative ? "-" : ""}${abs}`;
  const digits = String(abs).padStart(p + 1, "0");
  const whole = digits.slice(0, digits.length - p);
  const frac = digits.slice(digits.length - p);
  return `${negative && abs !== 0 ? "-" : ""}${whole}.${frac}`;
}
