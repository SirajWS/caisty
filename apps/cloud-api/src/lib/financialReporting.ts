/**
 * REFUND.4a — unified POS financial reporting foundation.
 *
 * Original sale amounts are immutable. Confirmed refund events are the only
 * monetary corrections. CorrectionReceiptDocument is a projection and must not
 * be counted as a second transaction.
 *
 * Dashboard, Reports, Orders and POS Daily Report UIs are unchanged in 4a.
 * Those surfaces still mix KPI-status exclusion with event subtraction; 4b–4c
 * must switch to this contract rather than combining both methods.
 */

import {
  asPosQuantity,
  evaluateSaleFinancialInclusion,
  getCurrencyPrecision,
  isPosMoneyInteger,
  isSupportedBusinessCurrency,
  normalizeCurrencyCode,
} from "../../../../packages/business-currency/src/index.ts";
import { bucketPaymentMethod, type PaymentBucket } from "./portalOrders.js";
import {
  calendarDateInTimeZone,
  REPORTS_TIMEZONE,
} from "./portalReportsPeriod.js";
import { isRefundEventType } from "./receiptEventPayload.js";
import { RECEIPT_STATUS } from "./receiptStatus.js";

export const FINANCIAL_REPORTING_TIMEZONE = REPORTS_TIMEZONE;
export const QUANTITY_MILLI_FACTOR = 1000;

const CONFIRMED = "confirmed";
const EXCLUDED_FINANCIAL_STATUS = new Set([
  "pending",
  "failed",
  "rejected",
  "unconfirmed",
]);

export type FinancialPaymentMethod =
  | "cash"
  | "card"
  | "voucher"
  | "other"
  | "unallocated";

export type ProductIdentityKind =
  | "catalog_product"
  | "sku"
  | "original_line_id"
  | "receipt_line"
  | "name_unattributed"
  | "unattributed";

export type FinancialLineSource = "original_line" | "order_line";

export type CurrencyExclusionReason =
  | "foreign_currency"
  | "missing_currency"
  | "unsupported_currency"
  | "invalid_financial"
  | "inconsistent_currency";

export type FinancialReportingPeriod = {
  /** Inclusive calendar date YYYY-MM-DD in `timeZone`, or null for unbounded. */
  fromInclusive: string | null;
  /** Inclusive calendar date YYYY-MM-DD in `timeZone`, or null for unbounded. */
  toInclusive: string | null;
  timeZone: string;
};

export type FinancialReportingPaymentRow = {
  method: string | null | undefined;
  amountMinor: number;
  currency?: string | null;
};

export type FinancialReportingLineRow = {
  sku?: string | null;
  /** REPORTS.PRODUCT.IDENTITY.1 — org-verified Cloud catalog product (original lines only). */
  catalogProductId?: string | null;
  originalLineId?: string | null;
  lineIndex?: number | null;
  productName?: string | null;
  quantityMilli?: number | null;
  grossMinor: number;
  netMinor?: number | null;
  vatMinor?: number | null;
  source: FinancialLineSource;
};

export type FinancialReportingSale = {
  receiptId: string;
  orgId?: string | null;
  soldAt: string;
  grossMinor: number;
  netMinor?: number | null;
  vatMinor?: number | null;
  currency?: string | null;
  status?: string | null;
  paid?: boolean;
  financialCalculationVersion?: number | null;
  payments?: FinancialReportingPaymentRow[];
  lines?: FinancialReportingLineRow[];
};

export type FinancialReportingRefundLine = {
  sku?: string | null;
  originalLineId?: string | null;
  lineIndex?: number | null;
  productName?: string | null;
  quantityMilli?: number | null;
  grossMinor?: number | null;
  netMinor?: number | null;
  vatMinor?: number | null;
};

export type FinancialReportingRefund = {
  eventId: string;
  receiptId: string;
  orgId?: string | null;
  occurredAt: string;
  eventType: string;
  financialStatus?: string | null;
  grossMinor?: number | null;
  netMinor?: number | null;
  vatMinor?: number | null;
  currency?: string | null;
  refundPaymentMethod?: string | null;
  lines?: FinancialReportingRefundLine[];
};

export type FinancialReportingCancellation = {
  canceledAt: string;
  orgId?: string | null;
  paid?: boolean;
};

export type FinancialMoneyTotals = {
  grossMinor: number;
  netMinor: number;
  vatMinor: number;
  incompleteNetVat: boolean;
};

export type FinancialPaymentTotals = {
  cashMinor: number;
  cardMinor: number;
  voucherMinor: number;
  otherMinor: number;
  unallocatedMinor: number;
};

export type FinancialProductRow = {
  productKey: string;
  sku: string | null;
  productName: string | null;
  identityKind: ProductIdentityKind;
  originalQuantityMilli: number | null;
  refundedQuantityMilli: number | null;
  adjustedQuantityMilli: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  adjustedGrossMinor: number;
  quantityAttributionComplete: boolean;
};

export type NamedProductGroup = {
  productName: string;
  originalQuantityMilli: number | null;
  refundedQuantityMilli: number | null;
  adjustedQuantityMilli: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  adjustedGrossMinor: number;
  skuCount: number;
  quantityAttributionComplete: boolean;
};

export type CurrencyExclusionCounts = {
  foreignCurrency: number;
  missingCurrency: number;
  unsupportedCurrency: number;
  invalidFinancial: number;
  inconsistentCurrency: number;
};

/**
 * TAX.LEGACY.1 — totals per VAT calculation class. "inclusive" =
 * financialCalculationVersion 2; "legacy" = version 1 or not recorded (stored
 * VAT shown as recorded, no per-rate split). Sums of stored values only.
 */
export type VatCalculationTotals = {
  receiptCount: number;
  grossMinor: number;
  netMinor: number;
  vatMinor: number;
};

export type VatByCalculation = {
  inclusive: VatCalculationTotals;
  legacy: VatCalculationTotals;
};

function emptyVatByCalculation(): VatByCalculation {
  return {
    inclusive: { receiptCount: 0, grossMinor: 0, netMinor: 0, vatMinor: 0 },
    legacy: { receiptCount: 0, grossMinor: 0, netMinor: 0, vatMinor: 0 },
  };
}

function addVatByCalculation(
  target: VatByCalculation,
  version: number | null | undefined,
  amounts: { grossMinor: number; netMinor: number | null; vatMinor: number | null },
  countReceipt: boolean,
) {
  const bucket = version === 2 ? target.inclusive : target.legacy;
  if (countReceipt) bucket.receiptCount += 1;
  bucket.grossMinor += amounts.grossMinor;
  if (amounts.netMinor != null) bucket.netMinor += amounts.netMinor;
  if (amounts.vatMinor != null) bucket.vatMinor += amounts.vatMinor;
}

export type FinancialReportingResult = {
  currency: string;
  currencyPrecision: number;
  timeZone: string;
  period: FinancialReportingPeriod;
  original: FinancialMoneyTotals & {
    receiptCount: number;
    version2ReceiptCount: number;
    unversionedReceiptCount: number;
    /** TAX.LEGACY.1 */
    vatByCalculation: VatByCalculation;
    payments: FinancialPaymentTotals;
  };
  refunded: FinancialMoneyTotals & {
    confirmedEventCount: number;
    distinctReceiptCount: number;
    /** TAX.LEGACY.1: classified by the original receipt's calculation version. */
    vatByCalculation: VatByCalculation;
    payments: FinancialPaymentTotals;
  };
  adjusted: FinancialMoneyTotals & {
    payments: FinancialPaymentTotals;
  };
  counts: {
    unpaidCancellationCount: number;
    fullyRefundedReceiptCount: number;
    partiallyRefundedReceiptCount: number;
    confirmedRefundEventCount: number;
    distinctRefundedReceiptCount: number;
  };
  products: FinancialProductRow[];
  originalMovements: Array<{
    soldAt: string;
    grossMinor: number;
    netMinor: number | null;
    vatMinor: number | null;
  }>;
  refundedMovements: Array<{
    occurredAt: string;
    grossMinor: number;
    netMinor: number | null;
    vatMinor: number | null;
  }>;
  unattributedOriginalGrossMinor: number;
  unattributedRefundedGrossMinor: number;
  exclusions: CurrencyExclusionCounts;
  mixedCurrency: boolean;
  limitations: string[];
  cashHandoverVerified: false;
  providerPayoutVerified: false;
};

export type FinancialReportingInput = {
  sales: FinancialReportingSale[];
  refunds: FinancialReportingRefund[];
  unpaidCancellations?: FinancialReportingCancellation[];
  period?: {
    fromInclusive?: string | null;
    toInclusive?: string | null;
  };
  timeZone?: string;
  activeCurrency?: string | null;
  orgId?: string | null;
};

export function quantityToMilli(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isInteger(value)) {
    return value * QUANTITY_MILLI_FACTOR;
  }
  const quantity = asPosQuantity(value);
  if (!Number.isFinite(quantity)) return null;
  return Math.round(quantity * QUANTITY_MILLI_FACTOR);
}

export function milliToQuantity(milli: number | null): number | null {
  if (milli == null) return null;
  return milli / QUANTITY_MILLI_FACTOR;
}

export function isConfirmedMonetaryRefund(row: {
  eventType?: string | null;
  financialStatus?: string | null;
}): boolean {
  if (row.eventType && !isRefundEventType(row.eventType)) return false;
  const status = String(row.financialStatus || CONFIRMED).trim().toLowerCase();
  if (EXCLUDED_FINANCIAL_STATUS.has(status)) return false;
  return status === CONFIRMED;
}

export function classifyPaymentMethod(
  method: string | null | undefined,
): FinancialPaymentMethod {
  const trimmed = String(method || "").trim();
  if (!trimmed) return "unallocated";
  const bucket: PaymentBucket = bucketPaymentMethod(trimmed);
  if (bucket === "cash" || bucket === "card" || bucket === "voucher") {
    return bucket;
  }
  const lower = trimmed.toLowerCase();
  if (lower === "unknown" || lower === "unallocated") return "unallocated";
  return "other";
}

export function emptyPaymentTotals(): FinancialPaymentTotals {
  return {
    cashMinor: 0,
    cardMinor: 0,
    voucherMinor: 0,
    otherMinor: 0,
    unallocatedMinor: 0,
  };
}

function addPayment(
  totals: FinancialPaymentTotals,
  method: FinancialPaymentMethod,
  amount: number,
): void {
  if (method === "cash") totals.cashMinor += amount;
  else if (method === "card") totals.cardMinor += amount;
  else if (method === "voucher") totals.voucherMinor += amount;
  else if (method === "other") totals.otherMinor += amount;
  else totals.unallocatedMinor += amount;
}

function subtractPayments(
  original: FinancialPaymentTotals,
  refunded: FinancialPaymentTotals,
): FinancialPaymentTotals {
  return {
    cashMinor: original.cashMinor - refunded.cashMinor,
    cardMinor: original.cardMinor - refunded.cardMinor,
    voucherMinor: original.voucherMinor - refunded.voucherMinor,
    otherMinor: original.otherMinor - refunded.otherMinor,
    unallocatedMinor: original.unallocatedMinor - refunded.unallocatedMinor,
  };
}

export function instantCalendarDate(
  iso: string,
  timeZone: string = FINANCIAL_REPORTING_TIMEZONE,
): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return calendarDateInTimeZone(date, timeZone);
}

export function instantInReportingPeriod(
  iso: string | null | undefined,
  period: FinancialReportingPeriod,
): boolean {
  if (!iso) return false;
  const day = instantCalendarDate(iso, period.timeZone);
  if (!day) return false;
  if (period.fromInclusive && day < period.fromInclusive) return false;
  if (period.toInclusive && day > period.toInclusive) return false;
  return true;
}

function classifyCurrencyExclusion(
  activeCurrency: string,
  sources: Array<{ currency: string | null | undefined }>,
): CurrencyExclusionReason | null {
  const inclusion = evaluateSaleFinancialInclusion({
    activeCurrency,
    sources,
  });
  if (inclusion.included) return null;
  const recorded = inclusion.recordedCurrencies.map((code) =>
    normalizeCurrencyCode(code),
  );
  const unique = [...new Set(recorded.filter(Boolean))];
  const hasMissing = sources.some((source) => !normalizeCurrencyCode(source.currency));
  if (hasMissing) return "missing_currency";
  if (unique.some((code) => !isSupportedBusinessCurrency(code))) {
    return "unsupported_currency";
  }
  if (unique.length > 1) return "inconsistent_currency";
  if (unique.length === 1 && unique[0] !== normalizeCurrencyCode(activeCurrency)) {
    return "foreign_currency";
  }
  return "invalid_financial";
}

function validMoney(value: unknown): value is number {
  return isPosMoneyInteger(value);
}

function productKey(line: {
  catalogProductId?: string | null;
  sku?: string | null;
  originalLineId?: string | null;
  receiptId?: string;
  lineIndex?: number | null;
  productName?: string | null;
}): { key: string; kind: ProductIdentityKind; sku: string | null; name: string | null } {
  const sku = line.sku?.trim() || null;
  const name = line.productName?.trim() || null;
  // REPORTS.PRODUCT.IDENTITY.1 — one row per Cloud catalog product across all
  // registers. Lines without it (historical, local-only) keep the sku key.
  // Never the product name: the name stays display only.
  const catalogProductId = line.catalogProductId?.trim().toLowerCase() || null;
  if (catalogProductId) {
    return { key: `catalog:${catalogProductId}`, kind: "catalog_product", sku, name };
  }
  if (sku) return { key: `sku:${sku}`, kind: "sku", sku, name };
  const olid = line.originalLineId?.trim() || null;
  if (olid) return { key: `olid:${olid}`, kind: "original_line_id", sku: null, name };
  if (line.receiptId != null && line.lineIndex != null) {
    return {
      key: `line:${line.receiptId}:${line.lineIndex}`,
      kind: "receipt_line",
      sku: null,
      name,
    };
  }
  if (name) {
    return { key: `name:${name}`, kind: "name_unattributed", sku: null, name };
  }
  return { key: "unattributed", kind: "unattributed", sku: null, name: null };
}

function resolveRefundLine(
  refund: FinancialReportingRefund,
  line: FinancialReportingRefundLine,
  sale: FinancialReportingSale | undefined,
): ReturnType<typeof productKey> {
  if (sale?.lines?.length) {
    const byId = line.originalLineId
      ? sale.lines.find((row) => row.originalLineId === line.originalLineId)
      : undefined;
    const byIndex =
      line.lineIndex != null
        ? sale.lines.find((row) => row.lineIndex === line.lineIndex)
        : undefined;
    const bySku = line.sku
      ? sale.lines.find((row) => row.sku === line.sku)
      : undefined;
    const matched = byId || bySku || byIndex;
    if (matched) {
      return productKey({
        catalogProductId: matched.catalogProductId,
        sku: matched.sku,
        originalLineId: matched.originalLineId,
        receiptId: sale.receiptId,
        lineIndex: matched.lineIndex,
        productName: matched.productName || line.productName,
      });
    }
  }
  return productKey({
    sku: line.sku,
    originalLineId: line.originalLineId,
    receiptId: refund.receiptId,
    lineIndex: line.lineIndex,
    productName: line.productName,
  });
}

type MutableProduct = {
  sku: string | null;
  productName: string | null;
  identityKind: ProductIdentityKind;
  originalQuantityMilli: number | null;
  refundedQuantityMilli: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  originalQtyKnown: boolean;
  refundedQtyKnown: boolean;
};

function bumpQuantity(current: number | null, add: number | null): number | null {
  if (add == null) return current;
  return (current ?? 0) + add;
}

export function groupProductsByDisplayName(
  products: FinancialProductRow[],
): NamedProductGroup[] {
  const groups = new Map<string, NamedProductGroup & { skus: Set<string> }>();
  for (const row of products) {
    const name = row.productName?.trim() || "—";
    const current = groups.get(name) ?? {
      productName: name,
      originalQuantityMilli: null,
      refundedQuantityMilli: null,
      adjustedQuantityMilli: null,
      originalGrossMinor: 0,
      refundedGrossMinor: 0,
      adjustedGrossMinor: 0,
      skuCount: 0,
      quantityAttributionComplete: true,
      skus: new Set<string>(),
    };
    current.originalGrossMinor += row.originalGrossMinor;
    current.refundedGrossMinor += row.refundedGrossMinor;
    current.adjustedGrossMinor += row.adjustedGrossMinor;
    current.originalQuantityMilli = bumpQuantity(
      current.originalQuantityMilli,
      row.originalQuantityMilli,
    );
    current.refundedQuantityMilli = bumpQuantity(
      current.refundedQuantityMilli,
      row.refundedQuantityMilli,
    );
    if (!row.quantityAttributionComplete) {
      current.quantityAttributionComplete = false;
    }
    if (row.sku) current.skus.add(row.sku);
    groups.set(name, current);
  }
  return [...groups.values()].map((group) => {
    const original = group.originalQuantityMilli;
    const refunded = group.refundedQuantityMilli;
    return {
      productName: group.productName,
      originalQuantityMilli: original,
      refundedQuantityMilli: refunded,
      adjustedQuantityMilli:
        original != null && refunded != null ? original - refunded : original != null ? original : refunded != null ? -refunded : null,
      originalGrossMinor: group.originalGrossMinor,
      refundedGrossMinor: group.refundedGrossMinor,
      adjustedGrossMinor: group.adjustedGrossMinor,
      skuCount: group.skus.size,
      quantityAttributionComplete: group.quantityAttributionComplete,
    };
  });
}

export function aggregateFinancialReporting(
  input: FinancialReportingInput,
): FinancialReportingResult {
  const timeZone = input.timeZone || FINANCIAL_REPORTING_TIMEZONE;
  const period: FinancialReportingPeriod = {
    fromInclusive: input.period?.fromInclusive ?? null,
    toInclusive: input.period?.toInclusive ?? null,
    timeZone,
  };
  const activeCurrency = normalizeCurrencyCode(input.activeCurrency);
  const orgId = input.orgId ?? null;

  const limitations: string[] = [
    `Reporting calendar uses ${timeZone} (organization timezone; Europe/Berlin when none is configured).`,
    "Adjusted cash/card totals are financial allocations, not a verified physical drawer or provider payout.",
  ];

  const exclusions: CurrencyExclusionCounts = {
    foreignCurrency: 0,
    missingCurrency: 0,
    unsupportedCurrency: 0,
    invalidFinancial: 0,
    inconsistentCurrency: 0,
  };

  const markExclusion = (reason: CurrencyExclusionReason | null): void => {
    if (!reason) return;
    if (reason === "foreign_currency") exclusions.foreignCurrency += 1;
    else if (reason === "missing_currency") exclusions.missingCurrency += 1;
    else if (reason === "unsupported_currency") exclusions.unsupportedCurrency += 1;
    else if (reason === "inconsistent_currency") exclusions.inconsistentCurrency += 1;
    else exclusions.invalidFinancial += 1;
  };

  const originalPayments = emptyPaymentTotals();
  const refundedPayments = emptyPaymentTotals();
  const products = new Map<string, MutableProduct>();
  const seenEventIds = new Set<string>();
  const refundedReceiptIds = new Set<string>();
  const periodSaleById = new Map<string, FinancialReportingSale>();
  const allSalesById = new Map<string, FinancialReportingSale>();

  let originalGross = 0;
  let originalNet = 0;
  let originalVat = 0;
  let originalIncomplete = false;
  let originalReceiptCount = 0;
  let version2ReceiptCount = 0;
  let unversionedReceiptCount = 0;
  const originalVatByCalculation = emptyVatByCalculation();
  const refundedVatByCalculation = emptyVatByCalculation();
  let unattributedOriginalGross = 0;
  const originalMovements: Array<{
    soldAt: string;
    grossMinor: number;
    netMinor: number | null;
    vatMinor: number | null;
  }> = [];
  const refundedMovements: Array<{
    occurredAt: string;
    grossMinor: number;
    netMinor: number | null;
    vatMinor: number | null;
  }> = [];

  let refundedGross = 0;
  let refundedNet = 0;
  let refundedVat = 0;
  let refundedIncomplete = false;
  let confirmedEventCount = 0;
  let unattributedRefundedGross = 0;
  let mixedCurrency = false;

  const inOrg = (rowOrg: string | null | undefined) =>
    !orgId || !rowOrg || rowOrg === orgId;

  for (const sale of input.sales) {
    if (!inOrg(sale.orgId)) continue;
    allSalesById.set(sale.receiptId, sale);
  }

  for (const sale of input.sales) {
    if (!inOrg(sale.orgId)) continue;
    if (sale.paid === false) continue;
    const status = (sale.status ?? RECEIPT_STATUS.ACTIVE).trim().toLowerCase();
    if (status === RECEIPT_STATUS.VOIDED) continue;
    if (!instantInReportingPeriod(sale.soldAt, period)) continue;

    const paymentSources = [
      { currency: sale.currency },
      ...(sale.payments ?? []).map((payment) => ({ currency: payment.currency ?? sale.currency })),
    ];
    const currencyReason = classifyCurrencyExclusion(activeCurrency, paymentSources);
    if (currencyReason) {
      markExclusion(currencyReason);
      if (currencyReason === "foreign_currency" || currencyReason === "inconsistent_currency") {
        mixedCurrency = true;
      }
      continue;
    }
    if (!validMoney(sale.grossMinor)) {
      markExclusion("invalid_financial");
      continue;
    }

    periodSaleById.set(sale.receiptId, sale);
    originalMovements.push({
      soldAt: sale.soldAt,
      grossMinor: sale.grossMinor,
      netMinor: validMoney(sale.netMinor) ? sale.netMinor : null,
      vatMinor: validMoney(sale.vatMinor) ? sale.vatMinor : null,
    });
    originalReceiptCount += 1;
    if (sale.financialCalculationVersion === 2) version2ReceiptCount += 1;
    else unversionedReceiptCount += 1;
    addVatByCalculation(
      originalVatByCalculation,
      sale.financialCalculationVersion,
      {
        grossMinor: sale.grossMinor,
        netMinor: validMoney(sale.netMinor) ? sale.netMinor : null,
        vatMinor: validMoney(sale.vatMinor) ? sale.vatMinor : null,
      },
      true,
    );

    originalGross += sale.grossMinor;
    if (validMoney(sale.netMinor)) originalNet += sale.netMinor;
    else originalIncomplete = true;
    if (validMoney(sale.vatMinor)) originalVat += sale.vatMinor;
    else originalIncomplete = true;

    const payments = sale.payments ?? [];
    if (payments.length === 0) {
      addPayment(originalPayments, "unallocated", sale.grossMinor);
    } else {
      let allocated = 0;
      for (const payment of payments) {
        if (!validMoney(payment.amountMinor)) {
          markExclusion("invalid_financial");
          continue;
        }
        addPayment(originalPayments, classifyPaymentMethod(payment.method), payment.amountMinor);
        allocated += payment.amountMinor;
      }
      if (allocated !== sale.grossMinor) {
        limitations.push(
          `Receipt ${sale.receiptId} payment rows (${allocated}) differ from original gross (${sale.grossMinor}).`,
        );
      }
    }

    const lines = sale.lines ?? [];
    let lineGross = 0;
    if (lines.length === 0) {
      unattributedOriginalGross += sale.grossMinor;
    } else {
      for (const line of lines) {
        if (!validMoney(line.grossMinor)) {
          markExclusion("invalid_financial");
          continue;
        }
        lineGross += line.grossMinor;
        const identity = productKey({
          catalogProductId: line.catalogProductId,
          sku: line.sku,
          originalLineId: line.originalLineId,
          receiptId: sale.receiptId,
          lineIndex: line.lineIndex,
          productName: line.productName,
        });
        const current = products.get(identity.key) ?? {
          sku: identity.sku,
          productName: identity.name,
          identityKind: identity.kind,
          originalQuantityMilli: null,
          refundedQuantityMilli: null,
          originalGrossMinor: 0,
          refundedGrossMinor: 0,
          originalQtyKnown: true,
          refundedQtyKnown: true,
        };
        current.originalGrossMinor += line.grossMinor;
        if (line.quantityMilli == null) current.originalQtyKnown = false;
        else current.originalQuantityMilli = bumpQuantity(current.originalQuantityMilli, line.quantityMilli);
        if (identity.name && !current.productName) current.productName = identity.name;
        products.set(identity.key, current);
      }
      if (lineGross !== sale.grossMinor) {
        unattributedOriginalGross += sale.grossMinor - lineGross;
      }
    }
  }

  for (const refund of input.refunds) {
    if (!inOrg(refund.orgId)) continue;
    if (!isConfirmedMonetaryRefund(refund)) continue;
    const eventId = String(refund.eventId || "").trim();
    if (eventId) {
      if (seenEventIds.has(eventId)) continue;
      seenEventIds.add(eventId);
    }
    if (!instantInReportingPeriod(refund.occurredAt, period)) continue;
    if (!validMoney(refund.grossMinor) || (refund.grossMinor ?? 0) <= 0) {
      if (refund.grossMinor != null && !validMoney(refund.grossMinor)) {
        markExclusion("invalid_financial");
      }
      continue;
    }

    const sale = allSalesById.get(refund.receiptId);
    const currencyReason = classifyCurrencyExclusion(activeCurrency, [
      { currency: refund.currency ?? sale?.currency },
    ]);
    if (currencyReason) {
      markExclusion(currencyReason);
      if (currencyReason === "foreign_currency") mixedCurrency = true;
      continue;
    }

    confirmedEventCount += 1;
    refundedReceiptIds.add(refund.receiptId);
    refundedMovements.push({
      occurredAt: refund.occurredAt,
      grossMinor: refund.grossMinor,
      netMinor: validMoney(refund.netMinor) ? refund.netMinor : null,
      vatMinor: validMoney(refund.vatMinor) ? refund.vatMinor : null,
    });
    addVatByCalculation(
      refundedVatByCalculation,
      sale?.financialCalculationVersion,
      {
        grossMinor: refund.grossMinor,
        netMinor: validMoney(refund.netMinor) ? refund.netMinor : null,
        vatMinor: validMoney(refund.vatMinor) ? refund.vatMinor : null,
      },
      true,
    );
    refundedGross += refund.grossMinor;
    if (validMoney(refund.netMinor)) refundedNet += refund.netMinor;
    else refundedIncomplete = true;
    if (validMoney(refund.vatMinor)) refundedVat += refund.vatMinor;
    else refundedIncomplete = true;

    const method = classifyPaymentMethod(refund.refundPaymentMethod);
    const salePayments = sale?.payments ?? [];
    const uniqueSaleMethods = [
      ...new Set(salePayments.map((row) => classifyPaymentMethod(row.method))),
    ];
    if (method === "unallocated" && uniqueSaleMethods.length === 1) {
      addPayment(refundedPayments, uniqueSaleMethods[0], refund.grossMinor);
    } else if (method === "unallocated" && uniqueSaleMethods.length > 1) {
      addPayment(refundedPayments, "unallocated", refund.grossMinor);
      limitations.push(
        `Refund ${eventId || refund.receiptId} has mixed original payments and no stored allocation.`,
      );
    } else {
      addPayment(refundedPayments, method, refund.grossMinor);
    }

    const lines = refund.lines ?? [];
    let attributed = 0;
    if (lines.length === 0) {
      unattributedRefundedGross += refund.grossMinor;
    } else {
      for (const line of lines) {
        const gross = validMoney(line.grossMinor) ? line.grossMinor : null;
        if (gross == null) {
          unattributedRefundedGross += 0;
          continue;
        }
        attributed += gross;
        const identity = resolveRefundLine(refund, line, sale);
        const current = products.get(identity.key) ?? {
          sku: identity.sku,
          productName: identity.name,
          identityKind: identity.kind,
          originalQuantityMilli: null,
          refundedQuantityMilli: null,
          originalGrossMinor: 0,
          refundedGrossMinor: 0,
          originalQtyKnown: true,
          refundedQtyKnown: true,
        };
        current.refundedGrossMinor += gross;
        if (line.quantityMilli == null) current.refundedQtyKnown = false;
        else current.refundedQuantityMilli = bumpQuantity(current.refundedQuantityMilli, line.quantityMilli);
        if (identity.name && !current.productName) current.productName = identity.name;
        products.set(identity.key, current);
      }
      if (attributed !== refund.grossMinor) {
        unattributedRefundedGross += refund.grossMinor - attributed;
      }
    }
  }

  let fullyRefundedReceiptCount = 0;
  let partiallyRefundedReceiptCount = 0;
  for (const sale of periodSaleById.values()) {
    const status = (sale.status ?? "").trim().toLowerCase();
    if (status === RECEIPT_STATUS.REFUNDED) fullyRefundedReceiptCount += 1;
    else if (status === RECEIPT_STATUS.PARTIAL_REFUND) {
      partiallyRefundedReceiptCount += 1;
    }
  }

  const unpaidCancellationCount = (input.unpaidCancellations ?? []).filter(
    (row) =>
      inOrg(row.orgId) &&
      row.paid !== true &&
      instantInReportingPeriod(row.canceledAt, period),
  ).length;

  const productRows: FinancialProductRow[] = [...products.entries()]
    .map(([productKeyValue, row]) => {
      const originalQty = row.originalQuantityMilli;
      const refundedQty = row.refundedQuantityMilli;
      const qtyComplete = row.originalQtyKnown && row.refundedQtyKnown;
      return {
        productKey: productKeyValue,
        sku: row.sku,
        productName: row.productName,
        identityKind: row.identityKind,
        originalQuantityMilli: originalQty,
        refundedQuantityMilli: refundedQty,
        adjustedQuantityMilli:
          originalQty != null && refundedQty != null
            ? originalQty - refundedQty
            : originalQty != null && refundedQty == null
              ? originalQty
              : originalQty == null && refundedQty != null
                ? -refundedQty
                : null,
        originalGrossMinor: row.originalGrossMinor,
        refundedGrossMinor: row.refundedGrossMinor,
        adjustedGrossMinor: row.originalGrossMinor - row.refundedGrossMinor,
        quantityAttributionComplete: qtyComplete,
      };
    })
    .sort((a, b) => a.productKey.localeCompare(b.productKey));

  const productGrossOriginal = productRows.reduce((sum, row) => sum + row.originalGrossMinor, 0);
  const productGrossRefunded = productRows.reduce((sum, row) => sum + row.refundedGrossMinor, 0);
  if (productGrossOriginal + unattributedOriginalGross !== originalGross) {
    limitations.push("Product original gross plus unattributed original does not equal original sales gross.");
  }
  if (productGrossRefunded + unattributedRefundedGross !== refundedGross) {
    limitations.push("Product refunded gross plus unattributed refunded does not equal confirmed refunded gross.");
  }

  return {
    currency: activeCurrency,
    currencyPrecision: isSupportedBusinessCurrency(activeCurrency)
      ? getCurrencyPrecision(activeCurrency)
      : 2,
    timeZone,
    period,
    original: {
      grossMinor: originalGross,
      netMinor: originalNet,
      vatMinor: originalVat,
      incompleteNetVat: originalIncomplete,
      receiptCount: originalReceiptCount,
      version2ReceiptCount,
      unversionedReceiptCount,
      vatByCalculation: originalVatByCalculation,
      payments: originalPayments,
    },
    refunded: {
      grossMinor: refundedGross,
      netMinor: refundedNet,
      vatMinor: refundedVat,
      incompleteNetVat: refundedIncomplete,
      confirmedEventCount,
      distinctReceiptCount: refundedReceiptIds.size,
      vatByCalculation: refundedVatByCalculation,
      payments: refundedPayments,
    },
    adjusted: {
      grossMinor: originalGross - refundedGross,
      netMinor: originalNet - refundedNet,
      vatMinor: originalVat - refundedVat,
      incompleteNetVat: originalIncomplete || refundedIncomplete,
      payments: subtractPayments(originalPayments, refundedPayments),
    },
    counts: {
      unpaidCancellationCount,
      fullyRefundedReceiptCount,
      partiallyRefundedReceiptCount,
      confirmedRefundEventCount: confirmedEventCount,
      distinctRefundedReceiptCount: refundedReceiptIds.size,
    },
    products: productRows,
    originalMovements,
    refundedMovements,
    unattributedOriginalGrossMinor: unattributedOriginalGross,
    unattributedRefundedGrossMinor: unattributedRefundedGross,
    exclusions,
    mixedCurrency,
    limitations: [...new Set(limitations)],
    cashHandoverVerified: false,
    providerPayoutVerified: false,
  };
}

export type PosFinancialRecordSet = {
  receipts: Array<{
    id: string;
    orgId: string;
    soldAt: Date | string;
    grossCents: number;
    netCents: number;
    taxCents: number;
    currency: string | null;
    status: string | null;
    financialCalculationVersion: number | null;
    localReceiptId?: string | null;
    deviceId?: string | null;
    localOrderId?: string | null;
  }>;
  payments: Array<{
    orgId: string;
    deviceId: string;
    localReceiptId: string | null;
    method: string | null;
    amountCents: number;
    currency: string | null;
  }>;
  events: Array<{
    eventId: string;
    orgId: string;
    receiptId: string;
    eventType: string;
    occurredAt: Date | string;
    payload: Record<string, unknown> | null;
  }>;
  originalLines: Array<{
    receiptId: string;
    sku: string | null;
    catalogProductId?: string | null;
    originalLineId: string | null;
    lineIndex: number;
    productName: string | null;
    quantity: unknown;
    finalGrossCents: number;
    netCents: number;
    taxCents: number;
  }>;
  orderLines?: Array<{
    orgId: string;
    deviceId: string;
    localOrderId: string | null;
    sku: string | null;
    productName: string | null;
    lineIndex?: number | null;
    quantity: unknown;
    lineTotalCents: number;
  }>;
};

function asIso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return String(value);
}

function optionalInteger(value: unknown): number | null {
  return isPosMoneyInteger(value) ? value : null;
}

export function mapPosRecordsToReportingInput(
  records: PosFinancialRecordSet,
): FinancialReportingInput {
  const paymentsByReceipt = new Map<string, FinancialReportingPaymentRow[]>();
  const receiptLookup = new Map<string, PosFinancialRecordSet["receipts"][number]>();
  for (const receipt of records.receipts) {
    receiptLookup.set(
      `${receipt.orgId}:${receipt.deviceId ?? ""}:${receipt.localReceiptId ?? ""}`,
      receipt,
    );
    receiptLookup.set(receipt.id, receipt);
  }
  for (const payment of records.payments) {
    const receipt =
      receiptLookup.get(
        `${payment.orgId}:${payment.deviceId}:${payment.localReceiptId ?? ""}`,
      ) ?? null;
    if (!receipt) continue;
    const list = paymentsByReceipt.get(receipt.id) ?? [];
    list.push({
      method: payment.method,
      amountMinor: payment.amountCents,
      currency: payment.currency,
    });
    paymentsByReceipt.set(receipt.id, list);
  }

  const linesByReceipt = new Map<string, FinancialReportingLineRow[]>();
  for (const line of records.originalLines) {
    const list = linesByReceipt.get(line.receiptId) ?? [];
    list.push({
      sku: line.sku,
      catalogProductId: line.catalogProductId ?? null,
      originalLineId: line.originalLineId,
      lineIndex: line.lineIndex,
      productName: line.productName,
      quantityMilli: quantityToMilli(line.quantity),
      grossMinor: line.finalGrossCents,
      netMinor: line.netCents,
      vatMinor: line.taxCents,
      source: "original_line",
    });
    linesByReceipt.set(line.receiptId, list);
  }

  if (records.orderLines) {
    const receiptsWithOriginalLines = new Set(
      records.originalLines.map((line) => line.receiptId),
    );
    const receiptsByOrder = new Map<string, string>();
    for (const receipt of records.receipts) {
      if (!receipt.localOrderId || !receipt.deviceId) continue;
      receiptsByOrder.set(
        `${receipt.orgId}:${receipt.deviceId}:${receipt.localOrderId}`,
        receipt.id,
      );
    }
    for (const line of records.orderLines) {
      const receiptId = receiptsByOrder.get(
        `${line.orgId}:${line.deviceId}:${line.localOrderId ?? ""}`,
      );
      if (!receiptId) continue;
      if (receiptsWithOriginalLines.has(receiptId)) continue;
      const list = linesByReceipt.get(receiptId) ?? [];
      list.push({
        sku: line.sku,
        originalLineId: null,
        lineIndex: line.lineIndex ?? list.length,
        productName: line.productName,
        quantityMilli: quantityToMilli(line.quantity),
        grossMinor: line.lineTotalCents,
        source: "order_line",
      });
      linesByReceipt.set(receiptId, list);
    }
  }

  const sales: FinancialReportingSale[] = records.receipts.map((receipt) => ({
    receiptId: receipt.id,
    orgId: receipt.orgId,
    soldAt: asIso(receipt.soldAt),
    grossMinor: receipt.grossCents,
    netMinor: receipt.netCents,
    vatMinor: receipt.taxCents,
    currency: receipt.currency,
    status: receipt.status,
    financialCalculationVersion: receipt.financialCalculationVersion,
    payments: paymentsByReceipt.get(receipt.id) ?? [],
    lines: linesByReceipt.get(receipt.id) ?? [],
  }));

  const refunds: FinancialReportingRefund[] = [];
  for (const event of records.events) {
    if (!isRefundEventType(event.eventType)) continue;
    const payload = event.payload ?? {};
    const linesRaw = Array.isArray(payload.lines) ? payload.lines : [];
    refunds.push({
      eventId: event.eventId,
      receiptId: event.receiptId,
      orgId: event.orgId,
      occurredAt: asIso(event.occurredAt),
      eventType: event.eventType,
      financialStatus:
        typeof payload.financialStatus === "string" ? payload.financialStatus : CONFIRMED,
      grossMinor: optionalInteger(payload.amountCents),
      netMinor: optionalInteger(payload.netCents),
      vatMinor: optionalInteger(payload.taxCents),
      currency: typeof payload.currency === "string" ? payload.currency : null,
      refundPaymentMethod:
        typeof payload.refundPaymentMethod === "string"
          ? payload.refundPaymentMethod
          : null,
      lines: linesRaw.flatMap((raw) => {
        if (!raw || typeof raw !== "object") return [];
        const line = raw as Record<string, unknown>;
        return [
          {
            sku: typeof line.sku === "string" ? line.sku : null,
            originalLineId:
              typeof line.originalLineId === "string" ? line.originalLineId : null,
            lineIndex: optionalInteger(line.lineIndex),
            productName: typeof line.productName === "string" ? line.productName : null,
            quantityMilli: quantityToMilli(line.qty ?? line.quantity),
            grossMinor: optionalInteger(line.amountCents) ?? optionalInteger(line.grossCents),
            netMinor: optionalInteger(line.netCents),
            vatMinor: optionalInteger(line.taxCents),
          },
        ];
      }),
    });
  }

  return { sales, refunds };
}
