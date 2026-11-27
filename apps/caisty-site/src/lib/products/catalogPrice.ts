import {
  getCurrencyPrecision,
  isPosMoneyInteger,
  POS_MONEY_INT32_MAX,
  toMinorUnits,
} from "@caisty/business-currency";

export type CatalogPriceResult =
  | { ok: true; priceCents: number }
  | { ok: false; code: "invalid_amount" | "unsupported_currency" | "out_of_range" };

export type CatalogTaxResult =
  | { ok: true; taxRateBps: number | null }
  | { ok: false; code: "invalid_tax_rate" };

const MAX_TAX_BPS = 100_000;

function normalizeDecimalInput(value: string): string {
  return value.trim().replace(/\s+/g, "").replace(",", ".");
}

function fractionDigitCount(normalized: string): number {
  const dot = normalized.indexOf(".");
  if (dot < 0) return 0;
  return normalized.slice(dot + 1).length;
}

/** Integer-safe major-unit string for the product form (no currency symbol). */
export function formatPriceInputFromMinor(
  priceCents: number,
  currency: string,
): string {
  const digits = getCurrencyPrecision(currency);
  if (digits == null || !Number.isInteger(priceCents)) return "";
  const factor = 10 ** digits;
  const sign = priceCents < 0 ? "-" : "";
  const abs = Math.abs(priceCents);
  const whole = Math.trunc(abs / factor);
  const frac = abs % factor;
  if (digits === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(frac).padStart(digits, "0")}`;
}

export function parseCatalogPriceInput(
  raw: string,
  currency: string,
): CatalogPriceResult {
  const digits = getCurrencyPrecision(currency);
  if (digits == null) return { ok: false, code: "unsupported_currency" };

  const normalized = normalizeDecimalInput(raw);
  if (!normalized || normalized === "." || normalized === "-") {
    return { ok: false, code: "invalid_amount" };
  }
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return { ok: false, code: "invalid_amount" };
  }
  if (normalized.startsWith("-")) {
    return { ok: false, code: "invalid_amount" };
  }
  if (fractionDigitCount(normalized) > digits) {
    return { ok: false, code: "invalid_amount" };
  }

  const major = Number(normalized);
  const converted = toMinorUnits(major, currency);
  if (!converted.ok) {
    if (converted.error === "unsupported_currency") {
      return { ok: false, code: "unsupported_currency" };
    }
    if (converted.error === "out_of_range") {
      return { ok: false, code: "out_of_range" };
    }
    return { ok: false, code: "invalid_amount" };
  }
  if (converted.minor < 0 || !isPosMoneyInteger(converted.minor)) {
    return { ok: false, code: "out_of_range" };
  }
  if (converted.minor > POS_MONEY_INT32_MAX) {
    return { ok: false, code: "out_of_range" };
  }
  return { ok: true, priceCents: converted.minor };
}

/**
 * If the merchant did not change the displayed price string, keep the original
 * integer minor units instead of reconverting.
 */
export function resolveSubmitPriceCents(input: {
  raw: string;
  originalRaw: string | null;
  originalPriceCents: number | null;
  currency: string;
}): CatalogPriceResult {
  if (
    input.originalPriceCents != null &&
    input.originalRaw != null &&
    input.raw.trim() === input.originalRaw.trim()
  ) {
    if (!isPosMoneyInteger(input.originalPriceCents) || input.originalPriceCents < 0) {
      return { ok: false, code: "invalid_amount" };
    }
    return { ok: true, priceCents: input.originalPriceCents };
  }
  return parseCatalogPriceInput(input.raw, input.currency);
}

export function formatTaxRateBpsInput(taxRateBps: number | null | undefined): string {
  if (taxRateBps == null) return "";
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0) return "";
  const whole = Math.trunc(taxRateBps / 100);
  const frac = taxRateBps % 100;
  if (frac === 0) return String(whole);
  if (frac % 10 === 0) return `${whole}.${frac / 10}`;
  return `${whole}.${String(frac).padStart(2, "0")}`;
}

/** Percent string → API taxRateBps (1% = 100 bps). Empty → null. */
export function parseTaxPercentToBps(raw: string): CatalogTaxResult {
  const normalized = normalizeDecimalInput(raw);
  if (!normalized) return { ok: true, taxRateBps: null };
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return { ok: false, code: "invalid_tax_rate" };
  }
  const [wholePart, fracPart = ""] = normalized.split(".");
  const whole = Number(wholePart);
  const frac = fracPart.length === 0 ? 0 : Number(fracPart.padEnd(2, "0"));
  if (!Number.isInteger(whole) || !Number.isInteger(frac)) {
    return { ok: false, code: "invalid_tax_rate" };
  }
  const bps = whole * 100 + frac;
  if (bps < 0 || bps > MAX_TAX_BPS) {
    return { ok: false, code: "invalid_tax_rate" };
  }
  return { ok: true, taxRateBps: bps };
}

export function isHttpImageUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("data:")) return false;
  return /^https?:\/\//i.test(trimmed);
}
