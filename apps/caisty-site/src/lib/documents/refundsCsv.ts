/**
 * REFUND.4e — machine-readable Cancellations & Refunds CSV.
 */

import type { PortalRefundsResponse } from "../portalApi";
import { csvSafeCell } from "./reportsCsv";
import { sanitizeFilenamePart } from "./formatters";
import type { DocumentMeta } from "./types";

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

export type RefundsCsvInput = {
  meta: DocumentMeta;
  page: PortalRefundsResponse;
};

export function buildRefundsCsvFilename(
  periodLabel: string,
  generatedAt: Date,
): string {
  const stamp = generatedAt.toISOString().slice(0, 10);
  return `caisty-refunds-${sanitizeFilenamePart(periodLabel)}-${stamp}.csv`;
}

export function buildRefundsCsvContent(input: RefundsCsvInput): string {
  const { meta, page } = input;
  const precision = page.summary.currencyPrecision ?? 3;
  const currency = page.summary.currency || meta.currency || "";
  const periodFrom = meta.periodFrom || page.from || "";
  const periodTo = meta.periodTo || page.to || "";
  const generatedAt = meta.generatedAt.toISOString();
  const m = (n: number | null | undefined) => majorFromMinor(n, precision);

  const rows: unknown[][] = [];
  rows.push([
    "section",
    "field",
    "event_id",
    "event_kind",
    "event_type",
    "occurred_at",
    "receipt_number",
    "correction_reference",
    "local_order_id",
    "reason",
    "original_gross",
    "refunded_gross",
    "refunded_net",
    "refunded_vat",
    "cumulative_refunded_gross",
    "remaining_gross",
    "estimated_order_gross",
    "payment_method",
    "origin_device",
    "execution_device",
    "actor",
    "employee_name",
    "currency",
    "financial_applicable",
    "period_from",
    "period_to",
    "generated_at",
    "timezone",
    "currency_precision",
    "reporting_source",
    "reporting_scope",
    "period_label",
    // TAX.LEGACY.1: 2 = inclusive, 1 = legacy, empty = not recorded (legacy).
    "calculation_version",
  ]);

  const metaTail = [
    periodFrom,
    periodTo,
    generatedAt,
    page.timezone || meta.timezone,
    precision,
    meta.reportingSource || "Caisty Cloud",
    meta.reportingScope || "organization",
    meta.label,
  ];

  const pushSummary = (
    field: string,
    value: number | string | "",
  ) => {
    rows.push([
      "summary",
      field,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      currency,
      "",
      ...metaTail.slice(0, 2),
      generatedAt,
      page.timezone || meta.timezone,
      precision,
      meta.reportingSource || "Caisty Cloud",
      meta.reportingScope || "organization",
      meta.label,
      value,
    ]);
  };

  // Keep summary rows aligned: use a dedicated trailing value column via field/value pattern
  // Compatible machine-readable: put amounts in original_gross column for summary.
  const pushMetric = (field: string, amount: number | "") => {
    rows.push([
      "summary",
      field,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      amount,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      currency,
      "",
      periodFrom,
      periodTo,
      generatedAt,
      page.timezone || meta.timezone,
      precision,
      meta.reportingSource || "Caisty Cloud",
      meta.reportingScope || "organization",
      meta.label,
      "",
    ]);
  };

  pushMetric("confirmed_refunded_gross", m(page.summary.confirmedRefundedGrossMinor));
  pushMetric("confirmed_refunded_net", m(page.summary.confirmedRefundedNetMinor));
  pushMetric("confirmed_refunded_vat", m(page.summary.confirmedRefundedVatMinor));
  pushMetric("confirmed_refund_event_count", page.summary.confirmedRefundEventCount);
  pushMetric("distinct_affected_receipts", page.summary.distinctAffectedReceipts);
  pushMetric("fully_refunded_receipts", page.summary.fullyRefundedReceipts);
  pushMetric("partially_refunded_receipts", page.summary.partiallyRefundedReceipts);
  pushMetric("unpaid_cancellation_count", page.summary.unpaidCancellationCount);
  pushMetric("refund_payment_cash", m(page.summary.payments.cashMinor));
  pushMetric("refund_payment_card", m(page.summary.payments.cardMinor));
  pushMetric("refund_payment_voucher", m(page.summary.payments.voucherMinor));
  pushMetric("refund_payment_other", m(page.summary.payments.otherMinor));
  pushMetric("refund_payment_unallocated", m(page.summary.payments.unallocatedMinor));
  pushMetric("refund_payment_total", m(page.summary.payments.totalMinor));
  void pushSummary;

  for (const event of page.events) {
    rows.push([
      "event",
      "",
      event.eventId,
      event.kind,
      event.eventType,
      event.occurredAt,
      event.receiptNumber || "",
      event.correctionDisplayReference || "",
      event.localOrderId || "",
      event.reason || "",
      m(event.originalGrossMinor),
      event.financialApplicable ? m(event.refundedGrossMinor) : "",
      event.financialApplicable ? m(event.refundedNetMinor) : "",
      event.financialApplicable ? m(event.refundedVatMinor) : "",
      event.financialApplicable ? m(event.cumulativeRefundedGrossMinor) : "",
      event.financialApplicable ? m(event.remainingGrossMinor) : "",
      event.kind === "unpaid_cancellation"
        ? m(event.estimatedOrderGrossMinor)
        : "",
      event.paymentMethod || "",
      event.originDeviceName || event.originDeviceId || "",
      event.executionDeviceName || event.executionDeviceId || "",
      event.actor || "",
      event.employeeName || "",
      event.currency || currency,
      event.financialApplicable ? "true" : "false",
      periodFrom,
      periodTo,
      generatedAt,
      page.timezone || meta.timezone,
      precision,
      meta.reportingSource || "Caisty Cloud",
      meta.reportingScope || "organization",
      meta.label,
      event.financialCalculationVersion === 1 || event.financialCalculationVersion === 2
        ? String(event.financialCalculationVersion)
        : "",
    ]);
  }

  return `\uFEFF${rows.map((row) => row.map(csvEscape).join(",")).join("\n")}\n`;
}

export function exportRefundsCsv(input: RefundsCsvInput): void {
  const content = buildRefundsCsvContent(input);
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = buildRefundsCsvFilename(input.meta.label, input.meta.generatedAt);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
