/**
 * REFUND.3b — derived correction-receipt read model.
 *
 * Canonical document ID is the confirmed refund event_id. Documents are not
 * stored; they are projected from pos_receipt_events plus the original
 * pos_receipts financial snapshot. No additional pos_receipts rows, payments,
 * refund events, or tables.
 *
 * Display reference stability:
 * `{originalReceiptNumber}-C{nn}` is not a permanent identity. Confirmed
 * refund ordinals can change when an earlier-timestamp event is ingested later,
 * when two events share occurred_at, or when historical imports land out of
 * order. occurred_at alone is not an immutable sequence. This package therefore
 * uses `{originalReceiptNumber}:{eventId}` (or eventId when the original number
 * is missing). event_id is unique and never reallocated. An optional
 * unstableOrdinalHint is the 1-based position in the current
 * (occurredAt, eventId) list and must not be treated as identity.
 *
 * Historical remaining is original minus confirmed refunds through this event
 * in (occurredAt ASC, eventId ASC) order. Later refunds must not replace that
 * as-of-event remaining with the current receipt remaining.
 *
 * amountCents / *AmountCents fields are integer minor units. TND and LYD
 * values are millimes (precision 3), not centimes.
 */

import {
  FINANCIAL_CALCULATION_VERSION,
  getCurrencyPrecision,
  isKnownFinancialCalculationVersion,
} from "../../../../packages/business-currency/src/index.ts";

import {
  isRefundReasonCode,
  isRefundEventType,
  resolveRefundReasonLabel,
} from "./receiptEventPayload.js";
import { REFUND_FINANCIAL_STATUS_CONFIRMED } from "./refundReporting.js";

export const CORRECTION_PAGE_DEFAULT = 50;
export const CORRECTION_PAGE_MAX = 100;

export const CORRECTION_AMOUNT_UNIT_NOTE =
  "Integer minor units (amountCents naming). TND and LYD values are millimes (precision 3), not centimes.";

const EXCLUDED_FINANCIAL_STATUSES = new Set([
  "pending",
  "failed",
  "rejected",
  "cancelled",
  "canceled",
  "unconfirmed",
]);

export type CorrectionEventRecord = {
  eventId: string;
  eventType: string;
  occurredAt: Date | string;
  actor: string | null;
  deviceId: string | null;
  payload: unknown;
};

export type CorrectionOriginalReceipt = {
  id: string;
  orgId: string;
  deviceId: string;
  receiptNumber: string | null;
  grossCents: number;
  netCents: number;
  taxCents: number;
  currency: string;
  financialCalculationVersion: number | null;
  originalPaymentMethod?: string | null;
};

export type CorrectionRefundedLine = {
  originalLineId: string | null;
  originalLineIndex: number | null;
  storedProductName: string | null;
  storedTaxRateBps: number | null;
  storedUnitAmountCents: number | null;
  refundedQuantity: number | null;
  refundedGrossAmountCents: number | null;
  refundedNetAmountCents: number | null;
  refundedVatAmountCents: number | null;
};

export type CorrectionReceiptDocument = {
  correctionDocumentId: string;
  displayReference: string;
  displayReferenceKind: "original_receipt_number_and_event_id" | "event_id";
  unstableOrdinalHint: number | null;
  sequenceHintStable: false;
  refundEventId: string;
  originalReceiptId: string;
  originalReceiptNumber: string | null;
  organizationId: string;
  eventType: string;
  occurredAt: string;
  refundReasonCode: string | null;
  refundReasonLabel: string | null;
  refundReasonText: string | null;
  actorId: string | null;
  /** EMP.1e — employee who performed the refund (null for older refunds). */
  employeeId: string | null;
  employeeName: string | null;
  refundDeviceId: string | null;
  originalSaleDeviceId: string | null;
  /** Cloud station codes of the refund and original sale devices (from devices). */
  refundStationCode: string | null;
  originalStationCode: string | null;
  providerPayoutStatus: string | null;
  refundClassification: "partial" | "final" | "unknown";
  currency: string;
  currencyPrecision: number | null;
  financialCalculationVersion: number | null;
  originalGrossAmountCents: number;
  originalNetAmountCents: number;
  originalVatAmountCents: number;
  originalPaymentMethod: string | null;
  refundedGrossAmountCents: number | null;
  refundedNetAmountCents: number | null;
  refundedVatAmountCents: number | null;
  refundedQuantity: number | null;
  refundedLineAllocations: CorrectionRefundedLine[];
  cumulativeRefundedGrossAmountCentsAsOfEvent: number | null;
  cumulativeRefundedNetAmountCentsAsOfEvent: number | null;
  cumulativeRefundedVatAmountCentsAsOfEvent: number | null;
  remainingGrossAmountCentsAsOfEvent: number | null;
  remainingNetAmountCentsAsOfEvent: number | null;
  remainingVatAmountCentsAsOfEvent: number | null;
  complete: boolean;
  legacyReconstructed: boolean;
  incompleteLines: boolean;
  issuanceProvenance: "cloud_confirmed_event" | "stored_receipt_event";
  equalOccurredAtTieBreakApplied: boolean;
  missingFields: string[];
  integrityLimitations: string[];
  amountUnitNote: string;
};

export type CorrectionDocumentSummary = Pick<
  CorrectionReceiptDocument,
  | "correctionDocumentId"
  | "displayReference"
  | "displayReferenceKind"
  | "unstableOrdinalHint"
  | "sequenceHintStable"
  | "refundEventId"
  | "originalReceiptId"
  | "originalReceiptNumber"
  | "organizationId"
  | "eventType"
  | "occurredAt"
  | "refundReasonCode"
  | "refundReasonLabel"
  | "actorId"
  | "employeeId"
  | "employeeName"
  | "refundDeviceId"
  | "refundStationCode"
  | "originalStationCode"
  | "originalPaymentMethod"
  | "refundClassification"
  | "currency"
  | "currencyPrecision"
  | "financialCalculationVersion"
  | "refundedGrossAmountCents"
  | "refundedNetAmountCents"
  | "refundedVatAmountCents"
  | "refundedQuantity"
  | "cumulativeRefundedGrossAmountCentsAsOfEvent"
  | "remainingGrossAmountCentsAsOfEvent"
  | "remainingNetAmountCentsAsOfEvent"
  | "remainingVatAmountCentsAsOfEvent"
  | "complete"
  | "legacyReconstructed"
  | "incompleteLines"
  | "issuanceProvenance"
  | "equalOccurredAtTieBreakApplied"
>;

export type CorrectionListPage = {
  totalCount: number;
  limit: number;
  offset: number;
  ordering: {
    fields: ["occurredAt", "correctionDocumentId"];
    direction: "asc";
    note: string;
  };
  corrections: CorrectionDocumentSummary[];
};

function payloadRecord(payload: unknown): Record<string, unknown> {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

export function optionalInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function optionalFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function occurredAtIso(value: Date | string): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

export function occurredAtMs(value: Date | string): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function isConfirmedMonetaryRefundEvent(
  eventType: string,
  payload: unknown,
): boolean {
  if (!isRefundEventType(eventType)) return false;
  const record = payloadRecord(payload);
  const amount = optionalInteger(record.amountCents);
  if (amount == null || amount <= 0) return false;
  const status = optionalString(record.financialStatus)?.toLowerCase() ?? null;
  if (status && EXCLUDED_FINANCIAL_STATUSES.has(status)) return false;
  if (status && status !== REFUND_FINANCIAL_STATUS_CONFIRMED) return false;
  return true;
}

export function compareCorrectionEvents(
  a: CorrectionEventRecord,
  b: CorrectionEventRecord,
): number {
  const aMs = occurredAtMs(a.occurredAt);
  const bMs = occurredAtMs(b.occurredAt);
  if (aMs == null && bMs != null) return 1;
  if (aMs != null && bMs == null) return -1;
  if (aMs != null && bMs != null && aMs !== bMs) return aMs - bMs;
  return a.eventId.localeCompare(b.eventId);
}

export function buildCorrectionDisplayReference(
  originalReceiptNumber: string | null | undefined,
  eventId: string,
): { displayReference: string; displayReferenceKind: CorrectionReceiptDocument["displayReferenceKind"] } {
  const number = optionalString(originalReceiptNumber);
  if (number) {
    return {
      displayReference: `${number}:${eventId}`,
      displayReferenceKind: "original_receipt_number_and_event_id",
    };
  }
  return {
    displayReference: eventId,
    displayReferenceKind: "event_id",
  };
}

function mapRefundedLine(raw: unknown): CorrectionRefundedLine | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const line = raw as Record<string, unknown>;
  const originalLineIndex = optionalInteger(line.lineIndex);
  const qty = optionalFiniteNumber(line.qty) ?? optionalFiniteNumber(line.quantity);
  const gross =
    optionalInteger(line.amountCents) ?? optionalInteger(line.grossCents);
  const vat = optionalInteger(line.taxCents);
  const net = optionalInteger(line.netCents);
  const originalLineId = optionalString(line.originalLineId);
  const productName = optionalString(line.productName);
  const taxRateBps = optionalInteger(line.taxRateBps);
  const unitAmount =
    optionalInteger(line.unitAmountCents) ?? optionalInteger(line.unitPriceCents);
  if (
    originalLineIndex == null &&
    !originalLineId &&
    qty == null &&
    gross == null &&
    vat == null &&
    net == null &&
    !productName
  ) {
    return null;
  }
  return {
    originalLineId,
    originalLineIndex,
    storedProductName: productName,
    storedTaxRateBps: taxRateBps,
    storedUnitAmountCents: unitAmount,
    refundedQuantity: qty,
    refundedGrossAmountCents: gross,
    refundedNetAmountCents: net,
    refundedVatAmountCents: vat,
  };
}

function storedLines(payload: Record<string, unknown>): CorrectionRefundedLine[] {
  if (!Array.isArray(payload.lines)) return [];
  const mapped: CorrectionRefundedLine[] = [];
  for (const entry of payload.lines) {
    const line = mapRefundedLine(entry);
    if (line) mapped.push(line);
  }
  return mapped;
}

function refundedQuantityFromLines(lines: CorrectionRefundedLine[]): number | null {
  if (lines.length === 0) return null;
  let total = 0;
  let any = false;
  for (const line of lines) {
    if (line.refundedQuantity == null) continue;
    any = true;
    total += line.refundedQuantity;
  }
  return any ? total : null;
}

export function parseCorrectionPagination(query: {
  limit?: unknown;
  offset?: unknown;
}):
  | { ok: true; limit: number; offset: number }
  | { ok: false; code: string; message: string } {
  const rawLimit = query.limit;
  const rawOffset = query.offset;
  let limit = CORRECTION_PAGE_DEFAULT;
  let offset = 0;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== "") {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return {
        ok: false,
        code: "invalid_limit",
        message: "limit must be a positive integer.",
      };
    }
    limit = Math.min(parsed, CORRECTION_PAGE_MAX);
  }
  if (rawOffset !== undefined && rawOffset !== null && rawOffset !== "") {
    const parsed = Number(rawOffset);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return {
        ok: false,
        code: "invalid_offset",
        message: "offset must be a non-negative integer.",
      };
    }
    offset = parsed;
  }
  return { ok: true, limit, offset };
}

export function summarizeCorrectionDocument(
  document: CorrectionReceiptDocument,
): CorrectionDocumentSummary {
  return {
    correctionDocumentId: document.correctionDocumentId,
    displayReference: document.displayReference,
    displayReferenceKind: document.displayReferenceKind,
    unstableOrdinalHint: document.unstableOrdinalHint,
    sequenceHintStable: false,
    refundEventId: document.refundEventId,
    originalReceiptId: document.originalReceiptId,
    originalReceiptNumber: document.originalReceiptNumber,
    organizationId: document.organizationId,
    eventType: document.eventType,
    occurredAt: document.occurredAt,
    refundReasonCode: document.refundReasonCode,
    refundReasonLabel: document.refundReasonLabel,
    // REPORTS.UI.1 — identity/display fields for POS lists and exports; actorId
    // stays the original audit actor.
    actorId: document.actorId,
    employeeId: document.employeeId,
    employeeName: document.employeeName,
    refundDeviceId: document.refundDeviceId,
    refundStationCode: document.refundStationCode,
    originalStationCode: document.originalStationCode,
    originalPaymentMethod: document.originalPaymentMethod,
    refundClassification: document.refundClassification,
    currency: document.currency,
    currencyPrecision: document.currencyPrecision,
    financialCalculationVersion: document.financialCalculationVersion,
    refundedGrossAmountCents: document.refundedGrossAmountCents,
    refundedNetAmountCents: document.refundedNetAmountCents,
    refundedVatAmountCents: document.refundedVatAmountCents,
    refundedQuantity: document.refundedQuantity,
    cumulativeRefundedGrossAmountCentsAsOfEvent:
      document.cumulativeRefundedGrossAmountCentsAsOfEvent,
    remainingGrossAmountCentsAsOfEvent: document.remainingGrossAmountCentsAsOfEvent,
    remainingNetAmountCentsAsOfEvent: document.remainingNetAmountCentsAsOfEvent,
    remainingVatAmountCentsAsOfEvent: document.remainingVatAmountCentsAsOfEvent,
    complete: document.complete,
    legacyReconstructed: document.legacyReconstructed,
    incompleteLines: document.incompleteLines,
    issuanceProvenance: document.issuanceProvenance,
    equalOccurredAtTieBreakApplied: document.equalOccurredAtTieBreakApplied,
  };
}

export function paginateCorrectionDocuments(
  documents: CorrectionReceiptDocument[],
  limit: number,
  offset: number,
): CorrectionListPage {
  return {
    totalCount: documents.length,
    limit,
    offset,
    ordering: {
      fields: ["occurredAt", "correctionDocumentId"],
      direction: "asc",
      note:
        "Complete confirmed refund history, not the snapshot correctionEvents cap of 32. Documents beyond the first page are retrieved with offset. Ordinal C{nn} numbers are not used because they are not permanently stable.",
    },
    corrections: documents.slice(offset, offset + limit).map(summarizeCorrectionDocument),
  };
}

function addMissing(fields: string[], name: string, value: unknown) {
  if (value == null || value === "") fields.push(name);
}

export function buildCorrectionReceiptDocuments(input: {
  receipt: CorrectionOriginalReceipt;
  events: CorrectionEventRecord[];
  /** EMP.1e — display context resolved from Cloud records (never stored into events). */
  employeeNames?: ReadonlyMap<string, string>;
  stationCodes?: ReadonlyMap<string, string>;
}): CorrectionReceiptDocument[] {
  const confirmed = input.events
    .filter((event) => isConfirmedMonetaryRefundEvent(event.eventType, event.payload))
    .slice()
    .sort(compareCorrectionEvents);

  const occurredCounts = new Map<string, number>();
  for (const event of confirmed) {
    const key = occurredAtIso(event.occurredAt);
    occurredCounts.set(key, (occurredCounts.get(key) ?? 0) + 1);
  }

  let cumulativeGross: number | null = 0;
  let cumulativeNet: number | null = 0;
  let cumulativeVat: number | null = 0;
  let grossGap = false;
  let netGap = false;
  let vatGap = false;

  const documents: CorrectionReceiptDocument[] = [];
  for (let index = 0; index < confirmed.length; index += 1) {
    const event = confirmed[index];
    const payload = payloadRecord(event.payload);
    const lines = storedLines(payload);
    const refundedGross = optionalInteger(payload.amountCents);
    const refundedVat = optionalInteger(payload.taxCents);
    const refundedNet = optionalInteger(payload.netCents);
    const amountOnly = lines.length === 0;
    const missingFields: string[] = [];
    const integrityLimitations: string[] = [];

    if (refundedGross == null) {
      grossGap = true;
      cumulativeGross = null;
    } else if (cumulativeGross != null) {
      cumulativeGross += refundedGross;
    }
    if (refundedNet == null) {
      netGap = true;
      cumulativeNet = null;
    } else if (cumulativeNet != null) {
      cumulativeNet += refundedNet;
    }
    if (refundedVat == null) {
      vatGap = true;
      cumulativeVat = null;
    } else if (cumulativeVat != null) {
      cumulativeVat += refundedVat;
    }

    if (
      refundedGross != null &&
      refundedNet != null &&
      refundedVat != null &&
      refundedGross !== refundedNet + refundedVat
    ) {
      integrityLimitations.push(
        "stored_refund_gross_net_vat_inconsistent",
      );
    }

    const remainingGross =
      cumulativeGross == null
        ? null
        : input.receipt.grossCents - cumulativeGross;
    const remainingNet =
      cumulativeNet == null ? null : input.receipt.netCents - cumulativeNet;
    const remainingVat =
      cumulativeVat == null ? null : input.receipt.taxCents - cumulativeVat;

    if (grossGap) {
      integrityLimitations.push("historical_gross_gap_blocks_remaining");
    }
    if (netGap) integrityLimitations.push("historical_net_gap_blocks_remaining");
    if (vatGap) integrityLimitations.push("historical_vat_gap_blocks_remaining");

    const occurredKey = occurredAtIso(event.occurredAt);
    const equalOccurredAtTieBreakApplied = (occurredCounts.get(occurredKey) ?? 0) > 1;
    if (occurredAtMs(event.occurredAt) == null) {
      integrityLimitations.push("occurred_at_unparseable");
    }

    const financialStatus = optionalString(payload.financialStatus);
    const eventVersion = optionalInteger(payload.financialCalculationVersion);
    const receiptVersion = isKnownFinancialCalculationVersion(
      input.receipt.financialCalculationVersion,
    )
      ? input.receipt.financialCalculationVersion
      : null;
    const version = eventVersion ?? receiptVersion ?? null;
    const issuanceProvenance =
      financialStatus === REFUND_FINANCIAL_STATUS_CONFIRMED &&
      version === FINANCIAL_CALCULATION_VERSION.INCLUSIVE
        ? "cloud_confirmed_event"
        : "stored_receipt_event";
    const legacyReconstructed = issuanceProvenance !== "cloud_confirmed_event";

    const reasonCodeRaw = optionalString(payload.reasonCode);
    const refundReasonCode = reasonCodeRaw;
    const storedLabel = optionalString(payload.reasonLabel);
    const refundReasonText = optionalString(payload.reasonText);
    const refundReasonLabel =
      storedLabel ??
      (reasonCodeRaw && isRefundReasonCode(reasonCodeRaw)
        ? resolveRefundReasonLabel(reasonCodeRaw, refundReasonText)
        : null);

    const refundDeviceId =
      optionalString(payload.refundDeviceId) ?? optionalString(event.deviceId);
    const originalSaleDeviceId =
      optionalString(payload.originalSaleDeviceId) ?? input.receipt.deviceId;
    const originalPaymentMethod =
      optionalString(payload.originalPaymentMethod) ??
      optionalString(input.receipt.originalPaymentMethod);

    const refundedQuantity = refundedQuantityFromLines(lines);
    const quantityBased = lines.some((line) => line.refundedQuantity != null);
    const incompleteLines =
      quantityBased &&
      lines.some(
        (line) =>
          line.originalLineIndex == null ||
          line.refundedGrossAmountCents == null ||
          line.refundedQuantity == null,
      );

    addMissing(missingFields, "refundedGrossAmountCents", refundedGross);
    addMissing(missingFields, "refundedNetAmountCents", refundedNet);
    addMissing(missingFields, "refundedVatAmountCents", refundedVat);
    addMissing(missingFields, "refundReasonCode", refundReasonCode);
    addMissing(missingFields, "actorId", event.actor);
    addMissing(missingFields, "refundDeviceId", refundDeviceId);
    addMissing(missingFields, "originalPaymentMethod", originalPaymentMethod);
    addMissing(missingFields, "providerPayoutStatus", payload.payoutStatus);
    if (quantityBased) {
      for (const [lineIndex, line] of lines.entries()) {
        if (line.originalLineId == null) {
          missingFields.push(`refundedLineAllocations[${lineIndex}].originalLineId`);
        }
        if (line.storedTaxRateBps == null) {
          missingFields.push(`refundedLineAllocations[${lineIndex}].storedTaxRateBps`);
        }
        if (line.storedUnitAmountCents == null) {
          missingFields.push(`refundedLineAllocations[${lineIndex}].storedUnitAmountCents`);
        }
        if (line.storedProductName == null) {
          missingFields.push(`refundedLineAllocations[${lineIndex}].storedProductName`);
        }
      }
    }

    const currencyPrecision = getCurrencyPrecision(input.receipt.currency);
    if (currencyPrecision == null) {
      missingFields.push("currencyPrecision");
      integrityLimitations.push("unsupported_currency_precision");
    }

    let refundClassification: CorrectionReceiptDocument["refundClassification"] =
      "unknown";
    if (remainingGross != null) {
      refundClassification = remainingGross <= 0 ? "final" : "partial";
    }

    const complete =
      refundedGross != null &&
      refundedNet != null &&
      refundedVat != null &&
      refundedGross === refundedNet + refundedVat &&
      !incompleteLines &&
      integrityLimitations.length === 0;

    const identity = buildCorrectionDisplayReference(
      input.receipt.receiptNumber,
      event.eventId,
    );

    documents.push({
      correctionDocumentId: event.eventId,
      displayReference: identity.displayReference,
      displayReferenceKind: identity.displayReferenceKind,
      unstableOrdinalHint: index + 1,
      sequenceHintStable: false,
      refundEventId: event.eventId,
      originalReceiptId: input.receipt.id,
      originalReceiptNumber: input.receipt.receiptNumber,
      organizationId: input.receipt.orgId,
      eventType: event.eventType,
      occurredAt: occurredAtIso(event.occurredAt),
      refundReasonCode,
      refundReasonLabel,
      refundReasonText,
      actorId: optionalString(event.actor),
      employeeId: optionalString(payload.actorEmployeeId),
      employeeName:
        optionalString(payload.actorEmployeeName) ??
        (optionalString(payload.actorEmployeeId)
          ? input.employeeNames?.get(String(payload.actorEmployeeId)) ?? null
          : null),
      refundDeviceId,
      originalSaleDeviceId,
      refundStationCode: refundDeviceId ? input.stationCodes?.get(refundDeviceId) ?? null : null,
      originalStationCode: originalSaleDeviceId
        ? input.stationCodes?.get(originalSaleDeviceId) ?? null
        : null,
      providerPayoutStatus: optionalString(payload.payoutStatus),
      refundClassification,
      currency: input.receipt.currency,
      currencyPrecision,
      financialCalculationVersion: version,
      originalGrossAmountCents: input.receipt.grossCents,
      originalNetAmountCents: input.receipt.netCents,
      originalVatAmountCents: input.receipt.taxCents,
      originalPaymentMethod,
      refundedGrossAmountCents: refundedGross,
      refundedNetAmountCents: refundedNet,
      refundedVatAmountCents: refundedVat,
      refundedQuantity: amountOnly ? null : refundedQuantity,
      refundedLineAllocations: amountOnly ? [] : lines,
      cumulativeRefundedGrossAmountCentsAsOfEvent: cumulativeGross,
      cumulativeRefundedNetAmountCentsAsOfEvent: cumulativeNet,
      cumulativeRefundedVatAmountCentsAsOfEvent: cumulativeVat,
      remainingGrossAmountCentsAsOfEvent: remainingGross,
      remainingNetAmountCentsAsOfEvent: remainingNet,
      remainingVatAmountCentsAsOfEvent: remainingVat,
      complete,
      legacyReconstructed,
      incompleteLines,
      issuanceProvenance,
      equalOccurredAtTieBreakApplied,
      missingFields,
      integrityLimitations: [...new Set(integrityLimitations)],
      amountUnitNote: CORRECTION_AMOUNT_UNIT_NOTE,
    });
  }
  return documents;
}
