/**
 * WAVE2-B — read-only view of the payment-method correction audit trail
 * (license_events, type payment_method_corrected, written by PROVIDER.PAYMENT.METHOD.SYNC.1).
 * Never writes. Only whitelisted metadata fields are returned.
 */
import { and, desc, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";

/** Same value as PAYMENT_METHOD_CORRECTED_AUDIT_TYPE (kept literal so this view has no write-path import). */
export const PAYMENT_CORRECTION_AUDIT_TYPE = "payment_method_corrected";

export type PaymentCorrectionAuditItem = {
  eventId: string;
  occurredAt: string;
  correctedAt: string | null;
  previousMethod: string | null;
  newMethod: string | null;
  amountMinor: number | null;
  currency: string | null;
  reasonCode: string | null;
  actorType: string | null;
  actorName: string | null;
  deviceId: string | null;
  paymentId: string | null;
  localOrderId: string | null;
  correctionId: string | null;
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

export function projectPaymentCorrectionEvent(row: {
  id: string;
  createdAt: Date | string;
  metadata: Record<string, unknown> | null;
}): PaymentCorrectionAuditItem {
  const m = row.metadata ?? {};
  const amount = typeof m.amountCents === "number" && Number.isFinite(m.amountCents) ? m.amountCents : null;
  return {
    eventId: row.id,
    occurredAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    correctedAt: str(m.correctedAt),
    previousMethod: str(m.previousMethod),
    newMethod: str(m.newMethod),
    amountMinor: amount,
    currency: str(m.currency),
    reasonCode: str(m.reasonCode),
    actorType: str(m.actorType),
    actorName: str(m.actorName),
    deviceId: str(m.deviceId),
    paymentId: str(m.paymentId),
    localOrderId: str(m.localOrderId),
    correctionId: str(m.correctionId),
  };
}

export async function listPaymentCorrectionAudit(
  orgId: string,
  limit = 100,
): Promise<PaymentCorrectionAuditItem[]> {
  const cap = Math.min(Math.max(1, Math.trunc(limit) || 100), 200);
  const rows = await db
    .select({ id: licenseEvents.id, createdAt: licenseEvents.createdAt, metadata: licenseEvents.metadata })
    .from(licenseEvents)
    .where(and(eq(licenseEvents.orgId, orgId), eq(licenseEvents.type, PAYMENT_CORRECTION_AUDIT_TYPE)))
    .orderBy(desc(licenseEvents.createdAt))
    .limit(cap);
  return rows.map(projectPaymentCorrectionEvent);
}
