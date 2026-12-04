/**
 * Read-only lookup of derived correction documents.
 * Queries complete pos_receipt_events history. Does not write receipts,
 * events, payments, original lines, or provider payouts.
 */

import { and, eq, inArray, or, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import { employees } from "../db/schema/employees.js";
import {
  posReceiptEvents,
  posReceipts,
  posSalePayments,
} from "../db/schema/posSync.js";
import {
  buildCorrectionReceiptDocuments,
  paginateCorrectionDocuments,
  parseCorrectionPagination,
  type CorrectionListPage,
  type CorrectionOriginalReceipt,
  type CorrectionReceiptDocument,
} from "./correctionReceiptDocument.js";
import { normalizePaymentMethodBucket } from "./receiptEventPayload.js";
import { loadReceiptByIdentity } from "./receiptIdentity.js";

export type CorrectionDocumentResult =
  | { ok: true; document: CorrectionReceiptDocument }
  | { ok: false; code: string; message: string; statusCode: number };

export type CorrectionDocumentListResult =
  | { ok: true; page: CorrectionListPage }
  | { ok: false; code: string; message: string; statusCode: number };

function fail(
  code: string,
  message: string,
  statusCode: number,
): { ok: false; code: string; message: string; statusCode: number } {
  return { ok: false, code, message, statusCode };
}

async function loadReceiptForOrg(input: {
  orgId: string;
  receiptId: string;
  customerId?: string | null;
  requestingDeviceId?: string | null;
}): Promise<
  | { ok: true; receipt: CorrectionOriginalReceipt }
  | { ok: false; code: string; message: string; statusCode: number }
> {
  if (input.customerId) {
    const [row] = await db
      .select({
        id: posReceipts.id,
        orgId: posReceipts.orgId,
        deviceId: posReceipts.deviceId,
        receiptNumber: posReceipts.receiptNumber,
        localReceiptId: posReceipts.localReceiptId,
        localOrderId: posReceipts.localOrderId,
        grossCents: posReceipts.grossCents,
        netCents: posReceipts.netCents,
        taxCents: posReceipts.taxCents,
        currency: posReceipts.currency,
        financialCalculationVersion: posReceipts.financialCalculationVersion,
      })
      .from(posReceipts)
      .innerJoin(devices, eq(posReceipts.deviceId, devices.id))
      .where(
        and(
          eq(posReceipts.id, input.receiptId),
          eq(posReceipts.orgId, input.orgId),
          eq(devices.customerId, input.customerId),
        ),
      )
      .limit(1);
    if (!row) {
      return fail("receipt_not_found", "Receipt not found.", 404);
    }
    const originalPaymentMethod = await loadStoredOriginalPaymentMethod(row);
    return {
      ok: true,
      receipt: {
        id: row.id,
        orgId: row.orgId,
        deviceId: row.deviceId,
        receiptNumber: row.receiptNumber,
        grossCents: row.grossCents,
        netCents: row.netCents,
        taxCents: row.taxCents,
        currency: row.currency,
        financialCalculationVersion: row.financialCalculationVersion ?? null,
        originalPaymentMethod,
      },
    };
  }

  if (!input.requestingDeviceId) {
    return fail("receipt_not_found", "Receipt not found.", 404);
  }

  const resolved = await loadReceiptByIdentity(
    input.orgId,
    input.receiptId,
    input.requestingDeviceId,
  );
  if (!resolved.ok) return resolved;
  const receipt = resolved.receipt;
  const originalPaymentMethod = await loadStoredOriginalPaymentMethod({
    orgId: receipt.orgId,
    localReceiptId: receipt.localReceiptId,
    localOrderId: receipt.localOrderId,
  });
  return {
    ok: true,
    receipt: {
      id: receipt.id,
      orgId: receipt.orgId,
      deviceId: receipt.deviceId,
      receiptNumber: receipt.receiptNumber,
      grossCents: receipt.grossCents,
      netCents: receipt.netCents,
      taxCents: receipt.taxCents,
      currency: receipt.currency,
      financialCalculationVersion: receipt.financialCalculationVersion ?? null,
      originalPaymentMethod,
    },
  };
}

async function loadStoredOriginalPaymentMethod(receipt: {
  orgId: string;
  localReceiptId: string;
  localOrderId: string | null;
}): Promise<string | null> {
  const rows = await db
    .select({ method: posSalePayments.method })
    .from(posSalePayments)
    .where(
      and(
        eq(posSalePayments.orgId, receipt.orgId),
        or(
          eq(posSalePayments.localReceiptId, receipt.localReceiptId),
          receipt.localOrderId
            ? eq(posSalePayments.localOrderId, receipt.localOrderId)
            : sql`false`,
        ),
      ),
    )
    .limit(2);
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    const buckets = new Set(
      rows.map((row) => normalizePaymentMethodBucket(row.method) || row.method),
    );
    if (buckets.size > 1) return null;
  }
  return normalizePaymentMethodBucket(rows[0].method);
}

/**
 * EMP.1e — names and station codes shown on correction documents, read from
 * existing Cloud records (employees, devices) for this organization only.
 */
export async function loadCorrectionDisplayContext(
  orgId: string,
  receiptDeviceId: string,
  events: Array<{ deviceId: string | null; payload: unknown }>,
) {
  const employeeIds = new Set<string>();
  const deviceIds = new Set<string>([receiptDeviceId]);
  for (const event of events) {
    const payload = (event.payload && typeof event.payload === "object" ? event.payload : {}) as Record<string, unknown>;
    if (typeof payload.actorEmployeeId === "string" && payload.actorEmployeeId) {
      employeeIds.add(payload.actorEmployeeId);
    }
    for (const id of [event.deviceId, payload.refundDeviceId, payload.originalSaleDeviceId]) {
      if (typeof id === "string" && id) deviceIds.add(id);
    }
  }
  const employeeNames = new Map<string, string>();
  if (employeeIds.size > 0) {
    const rows = await db
      .select({ id: employees.id, displayName: employees.displayName })
      .from(employees)
      .where(and(eq(employees.orgId, orgId), inArray(employees.id, [...employeeIds])));
    for (const row of rows) employeeNames.set(row.id, row.displayName);
  }
  const stationCodes = new Map<string, string>();
  const deviceRows = await db
    .select({ id: devices.id, stationCode: devices.stationCode })
    .from(devices)
    .where(and(eq(devices.orgId, orgId), inArray(devices.id, [...deviceIds])));
  for (const row of deviceRows) {
    if (row.stationCode) stationCodes.set(row.id, row.stationCode);
  }
  return { employeeNames, stationCodes };
}

async function loadReceiptEvents(orgId: string, receiptId: string) {
  return db
    .select({
      eventId: posReceiptEvents.eventId,
      eventType: posReceiptEvents.eventType,
      occurredAt: posReceiptEvents.occurredAt,
      actor: posReceiptEvents.actor,
      deviceId: posReceiptEvents.deviceId,
      payload: posReceiptEvents.payload,
    })
    .from(posReceiptEvents)
    .where(
      and(eq(posReceiptEvents.orgId, orgId), eq(posReceiptEvents.receiptId, receiptId)),
    );
}

export async function listCorrectionDocumentsForReceipt(input: {
  orgId: string;
  receiptId: string;
  requestingDeviceId?: string | null;
  customerId?: string | null;
  limit?: unknown;
  offset?: unknown;
}): Promise<CorrectionDocumentListResult> {
  const page = parseCorrectionPagination({
    limit: input.limit,
    offset: input.offset,
  });
  if (!page.ok) return fail(page.code, page.message, 400);

  const receipt = await loadReceiptForOrg(input);
  if (!receipt.ok) return receipt;
  const events = await loadReceiptEvents(receipt.receipt.orgId, receipt.receipt.id);
  const documents = buildCorrectionReceiptDocuments({
    receipt: receipt.receipt,
    events,
    ...(await loadCorrectionDisplayContext(receipt.receipt.orgId, receipt.receipt.deviceId, events)),
  });
  return {
    ok: true,
    page: paginateCorrectionDocuments(documents, page.limit, page.offset),
  };
}

export async function getCorrectionDocumentByEventId(input: {
  orgId: string;
  eventId: string;
  originalReceiptId?: string | null;
  requestingDeviceId?: string | null;
  customerId?: string | null;
}): Promise<CorrectionDocumentResult> {
  const eventId = String(input.eventId || "").trim();
  if (!eventId) {
    return fail("correction_document_not_found", "Correction document not found.", 404);
  }

  const [eventRow] = await db
    .select({
      eventId: posReceiptEvents.eventId,
      receiptId: posReceiptEvents.receiptId,
      orgId: posReceiptEvents.orgId,
      eventType: posReceiptEvents.eventType,
      occurredAt: posReceiptEvents.occurredAt,
      actor: posReceiptEvents.actor,
      deviceId: posReceiptEvents.deviceId,
      payload: posReceiptEvents.payload,
    })
    .from(posReceiptEvents)
    .where(and(eq(posReceiptEvents.eventId, eventId), eq(posReceiptEvents.orgId, input.orgId)))
    .limit(1);

  if (!eventRow) {
    return fail("correction_document_not_found", "Correction document not found.", 404);
  }

  if (input.originalReceiptId && eventRow.receiptId !== input.originalReceiptId) {
    return fail(
      "event_receipt_mismatch",
      "This correction event does not belong to the requested receipt.",
      404,
    );
  }

  const receipt = await loadReceiptForOrg({
    orgId: input.orgId,
    receiptId: eventRow.receiptId,
    customerId: input.customerId,
    requestingDeviceId: input.requestingDeviceId,
  });
  if (!receipt.ok) return receipt;

  const events = await loadReceiptEvents(receipt.receipt.orgId, receipt.receipt.id);
  const documents = buildCorrectionReceiptDocuments({
    receipt: receipt.receipt,
    events,
    ...(await loadCorrectionDisplayContext(receipt.receipt.orgId, receipt.receipt.deviceId, events)),
  });
  const document = documents.find((row) => row.correctionDocumentId === eventId);
  if (!document) {
    return fail("correction_document_not_found", "Correction document not found.", 404);
  }
  return { ok: true, document };
}
