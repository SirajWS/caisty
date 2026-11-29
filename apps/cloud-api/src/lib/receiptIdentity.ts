import { and, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { posReceipts } from "../db/schema/posSync.js";
import { isCatalogUuid } from "./catalogProductValidation.js";

export type ReceiptIdentityRow = {
  id: string;
  orgId: string;
  customerId: string | null;
  deviceId: string;
  localReceiptId: string;
  localOrderId: string | null;
  receiptNumber: string | null;
  netCents: number;
  taxCents: number;
  grossCents: number;
  currency: string;
  financialCalculationVersion: number | null;
  soldAt: Date;
  status: string | null;
};

export type ReceiptIdentityLookup =
  | { ok: true; receipt: ReceiptIdentityRow }
  | { ok: false; code: string; message: string; statusCode: number };

const RECEIPT_IDENTITY_COLUMNS = {
  id: posReceipts.id,
  orgId: posReceipts.orgId,
  customerId: posReceipts.customerId,
  deviceId: posReceipts.deviceId,
  localReceiptId: posReceipts.localReceiptId,
  localOrderId: posReceipts.localOrderId,
  receiptNumber: posReceipts.receiptNumber,
  netCents: posReceipts.netCents,
  taxCents: posReceipts.taxCents,
  grossCents: posReceipts.grossCents,
  currency: posReceipts.currency,
  financialCalculationVersion: posReceipts.financialCalculationVersion,
  soldAt: posReceipts.soldAt,
  status: posReceipts.status,
};

function fail(code: string, message: string, statusCode: number): ReceiptIdentityLookup {
  return { ok: false, code, message, statusCode };
}

/**
 * Resolve a POS-supplied receipt identity inside one organization.
 *
 * A value that looks like a UUID is tried as the Cloud primary key first.
 * A miss must fall through to local_receipt_id (device-scoped, then unique
 * org-scoped). Ambiguous org matches are rejected. Other organizations are
 * never visible.
 */
export async function loadReceiptByIdentity(
  orgId: string,
  receiptId: string,
  requestingDeviceId: string,
): Promise<ReceiptIdentityLookup> {
  const id = String(receiptId || "").trim();
  if (!id) {
    return fail("receipt_not_found", "Receipt not found.", 404);
  }

  if (isCatalogUuid(id)) {
    const [byCloudId] = await db
      .select(RECEIPT_IDENTITY_COLUMNS)
      .from(posReceipts)
      .where(and(eq(posReceipts.id, id), eq(posReceipts.orgId, orgId)))
      .limit(1);
    if (byCloudId) return { ok: true, receipt: byCloudId };
  }

  const deviceScoped = await db
    .select(RECEIPT_IDENTITY_COLUMNS)
    .from(posReceipts)
    .where(
      and(
        eq(posReceipts.orgId, orgId),
        eq(posReceipts.deviceId, requestingDeviceId),
        eq(posReceipts.localReceiptId, id),
      ),
    )
    .limit(2);
  if (deviceScoped.length === 1) return { ok: true, receipt: deviceScoped[0] };
  if (deviceScoped.length > 1) {
    return fail(
      "ambiguous_receipt",
      "Multiple receipts match this local identity. Use the Cloud receipt UUID.",
      409,
    );
  }

  const orgScoped = await db
    .select(RECEIPT_IDENTITY_COLUMNS)
    .from(posReceipts)
    .where(and(eq(posReceipts.orgId, orgId), eq(posReceipts.localReceiptId, id)))
    .limit(3);
  if (orgScoped.length === 1) return { ok: true, receipt: orgScoped[0] };
  if (orgScoped.length > 1) {
    return fail(
      "ambiguous_receipt",
      "Multiple receipts match this local identity. Use the Cloud receipt UUID.",
      409,
    );
  }
  return fail("receipt_not_found", "Receipt not found.", 404);
}

export function publicReceiptIdentity(receipt: ReceiptIdentityRow) {
  return {
    cloudReceiptId: receipt.id,
    localReceiptId: receipt.localReceiptId,
    receiptNumber: receipt.receiptNumber,
    status: receipt.status,
    sourceDeviceId: receipt.deviceId,
    currency: receipt.currency,
    grossCents: receipt.grossCents,
    taxCents: receipt.taxCents,
    netCents: receipt.netCents,
    financialCalculationVersion: receipt.financialCalculationVersion ?? null,
  };
}
