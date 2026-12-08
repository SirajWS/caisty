/**
 * REFUND.4c.6.1 — machine-readable Reports CSV from authoritative Cloud finance.
 * Monetary cells are major-unit decimals without currency symbols.
 * Negative numbers are preserved; formula injection applies to text only.
 */

import { vatCalculationSplit } from "../reports/vatCalculationSplit";
import { readPortalPosFinancial } from "../portal/posFinancial";
import { sanitizeFilenamePart } from "./formatters";
import type { ReportsDocumentInput } from "./types";

/** Neutralize spreadsheet formula injection on user-controlled text. */
export function csvSafeCell(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  let text = String(value);
  // Preserve plain numeric strings (including negatives / decimals).
  if (/^-?\d+(\.\d+)?$/.test(text)) return text;
  if (/^[=+@]/.test(text) || text.startsWith("\t") || text.startsWith("\r")) {
    text = `'${text}`;
  } else if (text.startsWith("-")) {
    text = `'${text}`;
  }
  return text;
}

function csvEscape(value: unknown): string {
  const safe = csvSafeCell(value);
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function majorFromMinor(
  minor: number | null | undefined,
  precision: number,
): number | "" {
  if (minor == null || !Number.isFinite(minor)) return "";
  const p = Number.isInteger(precision) ? precision : 3;
  return Number((minor / 10 ** p).toFixed(p));
}

export function buildReportsCsvFilename(
  periodLabel: string,
  generatedAt: Date,
): string {
  const stamp = generatedAt.toISOString().slice(0, 10);
  return `caisty-reports-${sanitizeFilenamePart(periodLabel)}-${stamp}.csv`;
}

export function buildReportsCsvContent(input: ReportsDocumentInput): string {
  const { meta, labels, summary } = input;
  const finance = readPortalPosFinancial(summary.posFinancial);
  const precision = finance?.currencyPrecision ?? 3;
  const currency = finance?.currency || meta.currency || "";
  const periodFrom =
    meta.periodFrom ||
    finance?.period.fromInclusive ||
    summary.from ||
    "";
  const periodTo =
    meta.periodTo || finance?.period.toInclusive || summary.to || "";
  const generatedAt = meta.generatedAt.toISOString();
  const rows: unknown[][] = [];

  rows.push([
    "section",
    "field",
    "sku",
    "original",
    "refunded",
    "adjusted",
    "qty_original",
    "qty_refunded",
    "qty_adjusted",
    "sales_count",
    "bucket",
    "period_from",
    "period_to",
    "generated_at",
    "timezone",
    "currency",
    "currency_precision",
    "reporting_source",
    "reporting_scope",
    "period_label",
  ]);

  const metaTail = [
    periodFrom,
    periodTo,
    generatedAt,
    meta.timezone,
    currency,
    precision,
    meta.reportingSource || labels.reportingSourceCloud,
    meta.reportingScope || labels.scopeOrganization,
    meta.label,
  ];

  const pushSummary = (
    field: string,
    original: number | "" | null,
    refunded: number | "" | null,
    adjusted: number | "" | null,
  ) => {
    rows.push([
      "financial_summary",
      field,
      "",
      original ?? "",
      refunded ?? "",
      adjusted ?? "",
      "",
      "",
      "",
      "",
      "",
      ...metaTail,
    ]);
  };

  if (!finance) {
    rows.push([
      "notice",
      "finance_unavailable",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      ...metaTail,
    ]);
  } else {
    const m = (n: number) => majorFromMinor(n, precision);
    pushSummary("original_gross", m(finance.original.grossMinor), "", "");
    pushSummary("refunded_gross", "", m(finance.refunded.grossMinor), "");
    pushSummary("adjusted_gross", "", "", m(finance.adjusted.grossMinor));
    pushSummary("original_net", m(finance.original.netMinor), "", "");
    pushSummary("refunded_net", "", m(finance.refunded.netMinor), "");
    pushSummary("adjusted_net", "", "", m(finance.adjusted.netMinor));
    pushSummary("original_vat", m(finance.original.vatMinor), "", "");
    pushSummary("refunded_vat", "", m(finance.refunded.vatMinor), "");
    pushSummary("adjusted_vat", "", "", m(finance.adjusted.vatMinor));
    // TAX.LEGACY.1: VAT and receipt counts per calculation version.
    for (const split of vatCalculationSplit(finance)) {
      pushSummary(`original_${split.id}`, m(split.originalMinor), "", "");
      pushSummary(`refunded_${split.id}`, "", m(split.refundedMinor), "");
      pushSummary(`adjusted_${split.id}`, "", "", m(split.adjustedMinor));
      pushSummary(`original_receipt_count_${split.calculation}`, split.originalReceiptCount, "", "");
    }
    pushSummary("original_receipt_count", finance.original.receiptCount, "", "");
    pushSummary(
      "confirmed_refund_event_count",
      "",
      finance.counts.confirmedRefundEventCount,
      "",
    );
    pushSummary(
      "fully_refunded_receipt_count",
      finance.counts.fullyRefundedReceiptCount,
      "",
      "",
    );
    pushSummary(
      "partially_refunded_receipt_count",
      finance.counts.partiallyRefundedReceiptCount,
      "",
      "",
    );
    pushSummary(
      "unpaid_cancellation_count",
      finance.counts.unpaidCancellationAvailable
        ? finance.counts.unpaidCancellationCount
        : "",
      "",
      "",
    );
    pushSummary(
      "online_revenue",
      "",
      "",
      m(summary.onlineRevenueCents ?? 0),
    );
    pushSummary(
      "adjusted_combined_revenue",
      "",
      "",
      m(finance.adjusted.grossMinor + (summary.onlineRevenueCents ?? 0)),
    );

    const pay = [
      ["CASH", "cashMinor"],
      ["CARD", "cardMinor"],
      ["VOUCHER", "voucherMinor"],
      ["OTHER", "otherMinor"],
      ["UNALLOCATED", "unallocatedMinor"],
    ] as const;
    for (const [method, key] of pay) {
      rows.push([
        "payment_matrix",
        method,
        "",
        m(finance.original.payments[key]),
        m(finance.refunded.payments[key]),
        m(finance.adjusted.payments[key]),
        "",
        "",
        "",
        "",
        "",
        ...metaTail,
      ]);
    }
    rows.push([
      "payment_matrix",
      "TOTAL",
      "",
      m(finance.original.grossMinor),
      m(finance.refunded.grossMinor),
      m(finance.adjusted.grossMinor),
      "",
      "",
      "",
      "",
      "",
      ...metaTail,
    ]);

    for (const [metric, o, r, a] of [
      ["NET", finance.original.netMinor, finance.refunded.netMinor, finance.adjusted.netMinor],
      ["VAT", finance.original.vatMinor, finance.refunded.vatMinor, finance.adjusted.vatMinor],
      ...vatCalculationSplit(finance).map(
        (split) =>
          [split.id.toUpperCase(), split.originalMinor, split.refundedMinor, split.adjustedMinor] as const,
      ),
      ["GROSS", finance.original.grossMinor, finance.refunded.grossMinor, finance.adjusted.grossMinor],
    ] as const) {
      rows.push([
        "tax_matrix",
        metric,
        "",
        m(o),
        m(r),
        m(a),
        "",
        "",
        "",
        "",
        "",
        ...metaTail,
      ]);
    }

    for (const point of summary.revenueSeries || []) {
      rows.push([
        "period_bucket",
        "",
        "",
        m(point.originalGrossMinor ?? 0),
        m(point.refundedGrossMinor ?? 0),
        m(point.adjustedGrossMinor ?? point.revenueMinor ?? 0),
        "",
        "",
        "",
        point.ordersCount ?? "",
        point.label || "",
        ...metaTail,
      ]);
    }

    const products = summary.productReporting?.products || [];
    for (const product of products) {
      rows.push([
        "product",
        product.productName,
        product.sku || product.productKey || "",
        m(product.originalGrossMinor),
        m(product.refundedGrossMinor),
        m(product.adjustedGrossMinor),
        product.originalQuantity ?? "",
        product.refundedQuantity ?? "",
        product.adjustedQuantity ?? "",
        "",
        "",
        ...metaTail,
      ]);
    }
  }

  rows.push([
    "meta",
    "period_id",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    summary.period,
    ...metaTail,
  ]);

  return `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\n")}\n`;
}

export function exportReportsCsv(input: ReportsDocumentInput): void {
  const content = buildReportsCsvContent(input);
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = buildReportsCsvFilename(input.meta.label, input.meta.generatedAt);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
