/**
 * Legacy REFUND.2 reporting helper. REFUND.4a authoritative contract:
 * `financialReporting.ts` (`aggregateFinancialReporting`).
 *
 * This wrapper keeps UTC ISO string period bounds and derived tax from
 * `taxRefundedFromPrevious` for existing tests. Do not use it for new
 * dashboard/report totals — those still double-count if combined with
 * `receiptCountsTowardKpis`.
 */

import {
  computeRefundedAmountCents,
  isRefundEventType,
} from "./receiptEventPayload.js";
import { taxRefundedFromPrevious, type PreviousRefundRow } from "./posRefundCalc.js";

export const REFUND_FINANCIAL_STATUS_CONFIRMED = "confirmed";

export type ReportingSale = {
  soldAt: string;
  grossCents: number;
  taxCents: number;
  netCents: number;
  paymentMethod?: string | null;
  paid?: boolean;
};

export type ReportingCorrection = {
  occurredAt: string;
  amountCents: number;
  taxCents: number;
  netCents: number;
  refundPaymentMethod?: string | null;
  financialStatus?: string | null;
  counted?: boolean;
};

export function isConfirmedFinancialCorrection(row: {
  financialStatus?: string | null;
}): boolean {
  const status = String(row.financialStatus || REFUND_FINANCIAL_STATUS_CONFIRMED).toLowerCase();
  return status === REFUND_FINANCIAL_STATUS_CONFIRMED;
}

export function correctionsFromReceiptEvents(
  events: Array<{ eventType: string; occurredAt?: string; payload: Record<string, unknown> }>,
  originalGrossCents: number,
  originalTaxCents: number,
): ReportingCorrection[] {
  const previous: PreviousRefundRow[] = [];
  const out: ReportingCorrection[] = [];
  for (const event of events) {
    if (!isRefundEventType(event.eventType)) continue;
    const amountCents =
      typeof event.payload.amountCents === "number" && Number.isInteger(event.payload.amountCents)
        ? event.payload.amountCents
        : 0;
    const financialStatus =
      typeof event.payload.financialStatus === "string"
        ? event.payload.financialStatus
        : REFUND_FINANCIAL_STATUS_CONFIRMED;
    const row: PreviousRefundRow = {
      amountCents,
      taxCents: event.payload.taxCents,
      lines: Array.isArray(event.payload.lines)
        ? (event.payload.lines as PreviousRefundRow["lines"])
        : [],
    };
    previous.push(row);
    const taxCents = taxRefundedFromPrevious(
      [row],
      originalTaxCents,
      originalGrossCents,
    );
    out.push({
      occurredAt: event.occurredAt || "",
      amountCents,
      taxCents,
      netCents: Math.max(0, amountCents - taxCents),
      refundPaymentMethod:
        typeof event.payload.refundPaymentMethod === "string"
          ? event.payload.refundPaymentMethod
          : null,
      financialStatus,
      counted: isConfirmedFinancialCorrection({ financialStatus }),
    });
  }
  return out;
}

export function aggregateRefundReporting(input: {
  sales: ReportingSale[];
  corrections: ReportingCorrection[];
  unpaidCancellations?: number;
  periodStart?: string | null;
  periodEnd?: string | null;
}) {
  const inPeriod = (iso: string | null | undefined) => {
    if (!iso) return true;
    if (input.periodStart && iso < input.periodStart) return false;
    if (input.periodEnd && iso > input.periodEnd) return false;
    return true;
  };

  const paidSales = input.sales.filter((sale) => sale.paid !== false);
  const periodSales = paidSales.filter((sale) => inPeriod(sale.soldAt));
  const originalGrossCents = periodSales.reduce((s, sale) => s + sale.grossCents, 0);
  const originalTaxCents = periodSales.reduce((s, sale) => s + sale.taxCents, 0);
  const originalNetCents = periodSales.reduce((s, sale) => s + sale.netCents, 0);

  const confirmed = input.corrections.filter(
    (row) => row.counted !== false && isConfirmedFinancialCorrection(row) && inPeriod(row.occurredAt),
  );
  const confirmedRefundCents = confirmed.reduce((s, row) => s + row.amountCents, 0);
  const confirmedTaxCents = confirmed.reduce((s, row) => s + row.taxCents, 0);

  const cashRefundCents = confirmed
    .filter((row) => String(row.refundPaymentMethod || "").toLowerCase() === "cash")
    .reduce((s, row) => s + row.amountCents, 0);
  const cardRefundCents = confirmed
    .filter((row) => String(row.refundPaymentMethod || "").toLowerCase() === "card")
    .reduce((s, row) => s + row.amountCents, 0);

  const cashSalesCents = periodSales
    .filter((sale) => String(sale.paymentMethod || "").toLowerCase() === "cash")
    .reduce((s, sale) => s + sale.grossCents, 0);
  const cardSalesCents = periodSales
    .filter((sale) => String(sale.paymentMethod || "").toLowerCase() === "card")
    .reduce((s, sale) => s + sale.grossCents, 0);

  const adjustedGrossCents = originalGrossCents - confirmedRefundCents;
  const adjustedTaxCents = originalTaxCents - confirmedTaxCents;
  const adjustedNetCents = adjustedGrossCents - adjustedTaxCents;

  return {
    originalGrossCents,
    originalTaxCents,
    originalNetCents,
    confirmedRefundCents,
    confirmedTaxCents,
    adjustedGrossCents,
    adjustedTaxCents,
    adjustedNetCents,
    cashRefundCents,
    cardRefundCents,
    cashBalanceCents: cashSalesCents - cashRefundCents,
    cardBalanceCents: cardSalesCents - cardRefundCents,
    unpaidCancellationCount: input.unpaidCancellations ?? 0,
  };
}

export function confirmedRefundedAmountFromEvents(
  events: Array<{ eventType: string; payload: Record<string, unknown> }>,
): number {
  return computeRefundedAmountCents(
    events.filter((event) => {
      const status =
        typeof event.payload.financialStatus === "string"
          ? event.payload.financialStatus
          : REFUND_FINANCIAL_STATUS_CONFIRMED;
      return isConfirmedFinancialCorrection({ financialStatus: status });
    }),
  );
}
