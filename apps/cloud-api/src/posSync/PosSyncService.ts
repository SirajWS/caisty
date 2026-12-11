import { and, eq, inArray, sql } from "drizzle-orm";
import {
  asPosQuantity,
  FINANCIAL_CALCULATION_VERSION,
  isKnownFinancialCalculationVersion,
  isPosMoneyInteger,
  isSupportedBusinessCurrency,
  validateOriginalLineFinancial,
  validateOriginalReceiptFinancials,
} from "../../../../packages/business-currency/src/index.ts";

import { IdempotencyService } from "../billing/IdempotencyService.js";
import { db } from "../db/client.js";
import { businessProfiles } from "../db/schema/businessProfiles.js";
import { catalogProducts } from "../db/schema/catalogProducts.js";
import { devices } from "../db/schema/devices.js";
import {
  posOrderLines,
  posOrders,
  posReceiptEvents,
  posReceiptOriginalLines,
  posReceipts,
  posSalePayments,
  posSyncBatches,
  posSyncEvents,
} from "../db/schema/posSync.js";
import type { PosDeviceAuthContext } from "../lib/posDeviceAuth.js";
import { receiptEventService } from "../lib/receiptEventService.js";
import { shiftService } from "../lib/shiftService.js";
import { channelSyncService } from "./channelSyncService.js";
import { DEFAULT_RECEIPT_STATUS } from "../lib/receiptStatus.js";
import { parseStationReceiptNumber } from "../lib/stationCode.js";
import { storeReceiptPresentationOnce } from "../lib/receiptPresentation.js";
import { parseCatalogProductId, parseIsoDate } from "./validateSyncBatch.js";
import { RECEIPT_EVENT_TYPES } from "../lib/receiptEventTypes.js";
import {
  SALE_ATTRIBUTION_SOURCE,
  saleCreatedEventId,
  verifySaleAttribution,
  type VerifiedSaleAttribution,
} from "./saleAttribution.js";
import { normalizeProviderSyncOrderPayment } from "../lib/normalizeProviderOrderPayment.js";
import { traceProviderOrderStage } from "../lib/providerOrderTrace.js";
import { mergePaymentMethodForSync, mergePaymentStatusForSync } from "./orderPaymentMerge.js";
import { getOrderStatusRank, mergeOrderStatusForSync } from "./orderStatusMerge.js";
import {
  authorizeOrderCancellation,
  dbOrderCancelDeps,
  type OrderCancelDeps,
} from "./orderCancelAuthorization.js";
import {
  confirmManualPosOrderPayment,
  isManualPosSettlementPayment,
} from "./manualPosPaymentSettlement.js";
import {
  applyPaymentMethodCorrection,
  verifyCorrectionActor,
} from "./paymentMethodCorrection.js";
import type {
  PosSyncPaymentMethodCorrectionPayload,
  PosSyncBatchRequest,
  PosSyncBatchResponse,
  PosSyncEvent,
  PosSyncFailedEvent,
  PosSyncReceiptIdentityAck,
  PosSyncOrderPayload,
  PosSyncPaymentPayload,
  PosSyncReceiptEventPayload,
  PosSyncReceiptOriginalLinePayload,
  PosSyncReceiptPayload,
  PosSyncShiftPayload,
  PosSyncChannelPayload,
  POS_SYNC_IDEMPOTENCY_SCOPE,
} from "./types.js";

const IDEMPOTENCY_SCOPE: typeof POS_SYNC_IDEMPOTENCY_SCOPE = "pos.sync.batch";

const SYNC_EVENT_UNIQUE_CONSTRAINT = "uq_pos_sync_events_org_sync_event_id";

type ChannelSyncTx = Pick<typeof db, "select" | "insert">;

class SyncEventDuplicateError extends Error {
  constructor() {
    super("Sync event already exists for organization.");
    this.name = "SyncEventDuplicateError";
  }
}

const RECEIPT_NUMBER_UNIQUE_CONSTRAINT =
  "uq_pos_receipts_org_station_receipt_number";

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "23505"
  );
}

/** EMP.1e.FIX.2 — order row snapshot used for sync updates. */
const orderSnapshotColumns = {
  id: posOrders.id,
  deviceId: posOrders.deviceId,
  status: posOrders.status,
  paymentStatus: posOrders.paymentStatus,
  totalCents: posOrders.totalCents,
  currency: posOrders.currency,
};

type OrderSnapshot = {
  id: string;
  deviceId: string;
  status: string;
  paymentStatus: string | null;
  totalCents: number;
  currency: string;
};

/** Provider/online orders carry a platform slug; POS checkout orders do not. */
function isProviderOrderPayload(payload: PosSyncOrderPayload): boolean {
  const platform = String(payload.platform ?? "").trim().toLowerCase();
  return Boolean(platform && platform !== "unknown");
}

/** Drop null/empty values so an update never erases stored order details. */
function withoutEmptyFields<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) => value != null && !(typeof value === "string" && value.trim() === ""),
    ),
  ) as Partial<T>;
}

function snapshotLineKey(line: {
  lineIndex: number;
  originalLineId?: string | null;
  sku?: string | null;
  productName?: string | null;
  quantity: number | string;
  unitPriceCents: number;
  preDiscountGrossCents: number;
  itemDiscountCents: number;
  cartDiscountCents: number;
  finalGrossCents: number;
  taxCents: number;
  netCents: number;
  taxRateBps: number;
}) {
  return JSON.stringify({
    lineIndex: line.lineIndex,
    originalLineId: line.originalLineId ?? null,
    sku: line.sku ?? null,
    productName: line.productName ?? null,
    quantity: asPosQuantity(line.quantity),
    unitPriceCents: line.unitPriceCents,
    preDiscountGrossCents: line.preDiscountGrossCents,
    itemDiscountCents: line.itemDiscountCents,
    cartDiscountCents: line.cartDiscountCents,
    finalGrossCents: line.finalGrossCents,
    taxCents: line.taxCents,
    netCents: line.netCents,
    taxRateBps: line.taxRateBps,
  });
}

function originalLinesMatch(
  stored: Array<{
    lineIndex: number;
    originalLineId: string | null;
    sku: string | null;
    productName: string | null;
    quantity: unknown;
    unitPriceCents: number;
    preDiscountGrossCents: number;
    itemDiscountCents: number;
    cartDiscountCents: number;
    finalGrossCents: number;
    taxCents: number;
    netCents: number;
    taxRateBps: number;
  }>,
  incoming: PosSyncReceiptOriginalLinePayload[],
) {
  if (stored.length !== incoming.length) return false;
  const left = [...stored].sort((a, b) => a.lineIndex - b.lineIndex).map(snapshotLineKey);
  const right = [...incoming].sort((a, b) => a.lineIndex - b.lineIndex).map(snapshotLineKey);
  return left.every((value, i) => value === right[i]);
}

function isReceiptNumberUniqueViolation(err: unknown): boolean {
  if (!isUniqueViolation(err)) return false;
  const typed = err as { constraint?: string; message?: string; detail?: string };
  if (typed.constraint === RECEIPT_NUMBER_UNIQUE_CONSTRAINT) return true;
  const blob = `${typed.message ?? ""} ${typed.detail ?? ""}`;
  return blob.includes(RECEIPT_NUMBER_UNIQUE_CONSTRAINT);
}

function isSyncEventUniqueViolation(err: unknown): boolean {
  if (!isUniqueViolation(err)) {
    return false;
  }
  const constraint = (err as { constraint?: string }).constraint;
  if (typeof constraint === "string" && constraint.length > 0) {
    return constraint === SYNC_EVENT_UNIQUE_CONSTRAINT;
  }
  return true;
}

export class PosSyncService {
  constructor(private readonly idempotency = new IdempotencyService()) {}

  /** EMP.1e — overridable in tests. */
  orderCancelDeps: OrderCancelDeps = dbOrderCancelDeps;

  async processBatch(
    request: PosSyncBatchRequest,
    auth: PosDeviceAuthContext,
    idempotencyKey?: string,
  ): Promise<PosSyncBatchResponse> {
    if (idempotencyKey) {
      const requestHash = IdempotencyService.hash({
        deviceId: auth.deviceId,
        batch: request.batch,
        events: request.events,
      });

      const cached = await this.idempotency.get<PosSyncBatchResponse>(
        idempotencyKey,
        requestHash,
        auth.orgId,
      );
      if (cached.hit) {
        return this.ensureReceiptIdentities(cached.value, request, auth);
      }
    }

    const existingBatch = await this.findExistingBatch(auth, request.batch.batchId);
    if (existingBatch) {
      return this.buildDuplicateBatchResponse(existingBatch, request, auth);
    }

    const response = await this.ingestBatch(request, auth, idempotencyKey);

    if (idempotencyKey) {
      const requestHash = IdempotencyService.hash({
        deviceId: auth.deviceId,
        batch: request.batch,
        events: request.events,
      });
      await this.idempotency.set(
        idempotencyKey,
        requestHash,
        response,
        auth.orgId,
        IDEMPOTENCY_SCOPE,
      );
    }

    return response;
  }

  private async findExistingBatch(
    auth: PosDeviceAuthContext,
    posBatchId: string,
  ) {
    const [batch] = await db
      .select()
      .from(posSyncBatches)
      .where(
        and(
          eq(posSyncBatches.orgId, auth.orgId),
          eq(posSyncBatches.deviceId, auth.deviceId),
          eq(posSyncBatches.posBatchId, posBatchId),
        ),
      )
      .limit(1);

    return batch ?? null;
  }

  private async buildDuplicateBatchResponse(
    batch: typeof posSyncBatches.$inferSelect,
    request: PosSyncBatchRequest,
    auth: PosDeviceAuthContext,
  ): Promise<PosSyncBatchResponse> {
    const receiptIdentities = await this.loadReceiptIdentitiesForEvents(
      auth,
      request.events,
    );
    return {
      ok: true,
      batchId: batch.id,
      posBatchId: batch.posBatchId,
      status: "duplicate_batch",
      accepted: [],
      duplicate: [],
      failed: [],
      counts: {
        accepted: batch.acceptedCount,
        duplicate: batch.duplicateCount,
        failed: batch.failedCount,
      },
      receiptIdentities,
    };
  }

  private async ingestBatch(
    request: PosSyncBatchRequest,
    auth: PosDeviceAuthContext,
    idempotencyKey?: string,
  ): Promise<PosSyncBatchResponse> {
    const accepted: string[] = [];
    const duplicate: string[] = [];
    const failed: PosSyncFailedEvent[] = [];
    const receiptIdentities: PosSyncReceiptIdentityAck[] = [];

    const [batch] = await db
      .insert(posSyncBatches)
      .values({
        orgId: auth.orgId,
        customerId: auth.customerId,
        deviceId: auth.deviceId,
        posBatchId: request.batch.batchId,
        batchSequence: request.batch.sequence ?? 1,
        status: "processing",
        eventCount: request.events.length,
        idempotencyKey: idempotencyKey ?? null,
        sentAt: request.batch.sentAt
          ? parseIsoDate(request.batch.sentAt, "batch.sentAt")
          : null,
      })
      .returning();

    const businessCurrency = await this.loadBusinessCurrency(auth.orgId);
    const needsStationCode = request.events.some(
      (event) => event.type === "receipt" && !event.ingestError,
    );
    const stationCode = needsStationCode
      ? await this.loadDeviceStationCode(auth.deviceId)
      : null;

    for (const event of request.events) {
      const outcome = await this.processEvent(
        event,
        auth,
        batch.id,
        businessCurrency,
        stationCode,
      );
      if (outcome.status === "accepted") {
        accepted.push(event.eventId);
        if (outcome.receiptIdentity) receiptIdentities.push(outcome.receiptIdentity);
      } else if (outcome.status === "duplicate") {
        duplicate.push(event.eventId);
        if (outcome.receiptIdentity) receiptIdentities.push(outcome.receiptIdentity);
      } else {
        failed.push({
          eventId: event.eventId,
          code: outcome.code,
          error: outcome.error,
        });
      }
    }

    const completedAt = new Date();
    await db
      .update(posSyncBatches)
      .set({
        status: "completed",
        acceptedCount: accepted.length,
        duplicateCount: duplicate.length,
        failedCount: failed.length,
        completedAt,
      })
      .where(eq(posSyncBatches.id, batch.id));

    await this.updateDeviceTelemetry(auth.deviceId, request, completedAt);

    return {
      ok: true,
      batchId: batch.id,
      posBatchId: request.batch.batchId,
      status: "completed",
      accepted,
      duplicate,
      failed,
      counts: {
        accepted: accepted.length,
        duplicate: duplicate.length,
        failed: failed.length,
      },
      receiptIdentities,
    };
  }

  private async updateDeviceTelemetry(
    deviceId: string,
    request: PosSyncBatchRequest,
    syncedAt: Date,
  ) {
    const telemetry = request.telemetry ?? {};
    await db
      .update(devices)
      .set({
        lastSalesSyncAt: syncedAt,
        ...(telemetry.appVersion ? { appVersion: telemetry.appVersion } : {}),
        ...(typeof telemetry.offlineQueueCount === "number"
          ? { offlineQueueCount: telemetry.offlineQueueCount }
          : {}),
      })
      .where(eq(devices.id, deviceId));
  }

  private async findExistingSyncEvent(
    orgId: string,
    syncEventId: string,
    dbClient: ChannelSyncTx = db,
  ) {
    const [existingEvent] = await dbClient
      .select({ id: posSyncEvents.id, status: posSyncEvents.status, deviceId: posSyncEvents.deviceId })
      .from(posSyncEvents)
      .where(
        and(
          eq(posSyncEvents.syncEventId, syncEventId),
          eq(posSyncEvents.orgId, orgId),
        ),
      )
      .limit(1);

    return existingEvent ?? null;
  }

  private async loadDeviceStationCode(deviceId: string): Promise<string | null> {
    const [row] = await db
      .select({ stationCode: devices.stationCode })
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);
    return row?.stationCode ?? null;
  }

  private receiptNumberConflict(message: string) {
    return {
      status: "failed" as const,
      code: "receipt_number_conflict",
      error: message,
    };
  }

  private validateIncomingReceiptNumber(
    receiptNumber: string | undefined,
    stationCode: string | null,
  ): { status: "failed"; code: string; error: string } | { receiptNumber?: string } {
    if (!receiptNumber) return {};
    const trimmed = receiptNumber.trim();
    const parsed = parseStationReceiptNumber(trimmed);
    if (!parsed) {
      if (/^R\d{8}-K/i.test(trimmed)) {
        return {
          status: "failed",
          code: "receipt_number_invalid",
          error: "Receipt number does not match RYYYYMMDD-Kxx-NNNN.",
        };
      }
      return { receiptNumber: trimmed };
    }
    if (!stationCode) {
      return {
        status: "failed",
        code: "receipt_number_invalid",
        error: "Device has no station code for the new receipt number format.",
      };
    }
    if (parsed.stationCode !== stationCode) {
      return {
        status: "failed",
        code: "receipt_number_mismatch",
        error: `Receipt number station ${parsed.stationCode} does not match device ${stationCode}.`,
      };
    }
    return { receiptNumber };
  }

  private async loadBusinessCurrency(orgId: string): Promise<string | null> {
    const [row] = await db
      .select({ currency: businessProfiles.currency })
      .from(businessProfiles)
      .where(eq(businessProfiles.orgId, orgId))
      .limit(1);
    return row?.currency ?? null;
  }

  private rejectEventCurrency(
    payloadCurrency: string | undefined,
    businessCurrency: string | null,
  ): { status: "failed"; code: string; error: string } | { currency: string } {
    const raw = payloadCurrency?.trim().toUpperCase() ?? "";
    if (!raw) {
      return {
        status: "failed",
        code: "currency_required",
        error: "currency is required.",
      };
    }
    if (!isSupportedBusinessCurrency(raw)) {
      return {
        status: "failed",
        code: "unsupported_currency",
        error: `Unsupported currency ${raw}.`,
      };
    }
    if (!businessCurrency || !isSupportedBusinessCurrency(businessCurrency)) {
      return {
        status: "failed",
        code: "business_currency_invalid",
        error: "Business currency is not configured.",
      };
    }
    if (raw !== businessCurrency) {
      return {
        status: "failed",
        code: "currency_mismatch",
        error: `Currency ${raw} does not match business currency ${businessCurrency}.`,
      };
    }
    return { currency: raw };
  }

  private failedRetryOwnerError(
    existing: { status: string; deviceId: string } | null,
    deviceId: string,
  ) {
    if (existing?.status === "failed" && existing.deviceId !== deviceId) {
      return { status: "failed" as const, code: "sync_event_device_mismatch",
        error: "Only the original device may retry this failed event." };
    }
    return null;
  }

  private async processEvent(
    event: PosSyncEvent,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
    stationCode: string | null,
  ): Promise<
    | {
        status: "accepted" | "duplicate";
        receiptIdentity?: PosSyncReceiptIdentityAck;
      }
    | { status: "failed"; code: string; error: string }
  > {
    const existingEvent = await this.findExistingSyncEvent(
      auth.orgId,
      event.eventId,
    );

    const ownerError = this.failedRetryOwnerError(existingEvent, auth.deviceId);
    if (ownerError) return ownerError;
    if (existingEvent && existingEvent.status !== "failed") {
      // EMP.1e.FIX.1 — POS order events reuse one deterministic event id per
      // order, so a known order event can carry a later status (accepted,
      // ready, delivered, cancelled). Apply that status change through the
      // regular order path (amount/currency conflict checks, monotonic status
      // merge, cancellation authorization); report "duplicate" when nothing
      // changes. All other financial events stay duplicate-only.
      if (event.type === "order" && !event.ingestError) {
        return this.upsertOrder(
          event.payload as PosSyncOrderPayload,
          auth,
          batchId,
          businessCurrency,
          { knownEvent: true },
        );
      }
      return this.duplicateFinancialEvent(
        event,
        auth,
        businessCurrency,
        stationCode,
      );
    }

    if (event.ingestError) {
      // Payload errors are per-event; do not enter channel/entity upserts.
    } else if (event.type === "channel") {
      return this.processChannelEventTransactional(event, auth, batchId);
    }

    if (existingEvent?.status === "failed") {
      return this.retryFailedFinancialEvent(
        event,
        auth,
        batchId,
        businessCurrency,
        existingEvent.id,
        stationCode,
      );
    }

    try {
      const entityOutcome = event.ingestError
        ? {
            status: "failed" as const,
            code: event.ingestError.code,
            error: event.ingestError.error,
          }
        : await this.upsertEntity(
            event,
            auth,
            batchId,
            businessCurrency,
            stationCode,
          );
      await db.insert(posSyncEvents).values({
        syncEventId: event.eventId,
        batchId,
        orgId: auth.orgId,
        deviceId: auth.deviceId,
        eventType: event.type,
        entityLocalId: this.entityLocalId(event),
        status: entityOutcome.status,
        errorCode: entityOutcome.status === "failed" ? entityOutcome.code : null,
        errorMessage:
          entityOutcome.status === "failed" ? entityOutcome.error : null,
      });
      return entityOutcome.status === "failed"
        ? entityOutcome
        : {
            status: entityOutcome.status,
            receiptIdentity: await this.receiptIdentityAck(event, auth, entityOutcome),
          };
    } catch (err: unknown) {
      // EMP.1e.FIX.1 — the same event processed concurrently: the other
      // request recorded it first.
      if (isSyncEventUniqueViolation(err)) {
        return { status: "duplicate" as const };
      }
      const message = err instanceof Error ? err.message : "Unknown error";
      await db.insert(posSyncEvents).values({
        syncEventId: event.eventId,
        batchId,
        orgId: auth.orgId,
        deviceId: auth.deviceId,
        eventType: event.type,
        entityLocalId: this.entityLocalId(event),
        status: "failed",
        errorCode: "server_error",
        errorMessage: message,
      });
      return { status: "failed", code: "server_error", error: message };
    }
  }

  private async retryFailedFinancialEvent(
    event: PosSyncEvent,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
    existingEventId: string,
    stationCode: string | null,
  ): Promise<
    | {
        status: "accepted" | "duplicate";
        receiptIdentity?: PosSyncReceiptIdentityAck;
      }
    | { status: "failed"; code: string; error: string }
  > {
    try {
      const entityOutcome = event.ingestError
        ? {
            status: "failed" as const,
            code: event.ingestError.code,
            error: event.ingestError.error,
          }
        : await this.upsertEntity(
            event,
            auth,
            batchId,
            businessCurrency,
            stationCode,
          );
      await db
        .update(posSyncEvents)
        .set({
          batchId,
          status: entityOutcome.status,
          errorCode: entityOutcome.status === "failed" ? entityOutcome.code : null,
          errorMessage:
            entityOutcome.status === "failed" ? entityOutcome.error : null,
        })
        .where(eq(posSyncEvents.id, existingEventId));
      return entityOutcome.status === "failed"
        ? entityOutcome
        : {
            status: entityOutcome.status,
            receiptIdentity: await this.receiptIdentityAck(event, auth, entityOutcome),
          };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unknown error";
      await db
        .update(posSyncEvents)
        .set({
          batchId,
          status: "failed",
          errorCode: "server_error",
          errorMessage: message,
        })
        .where(eq(posSyncEvents.id, existingEventId));
      return { status: "failed", code: "server_error", error: message };
    }
  }

  private async processChannelEventTransactional(
    event: PosSyncEvent,
    auth: PosDeviceAuthContext,
    batchId: string,
  ): Promise<
    | { status: "accepted" | "duplicate" }
    | { status: "failed"; code: string; error: string }
  > {
    try {
      return await db.transaction(async (tx) => {
        const existingEvent = await this.findExistingSyncEvent(
          auth.orgId,
          event.eventId,
          tx,
        );
        const ownerError = this.failedRetryOwnerError(existingEvent, auth.deviceId);
        if (ownerError) return ownerError;
        if (existingEvent && existingEvent.status !== "failed") {
          return { status: "duplicate" as const };
        }

        const outcome = await channelSyncService.processChannelEvent(
          event.payload as PosSyncChannelPayload,
          auth,
          batchId,
          tx,
        );

        const eventStatus = {
          batchId,
          status: outcome.status === "failed" ? "failed" : outcome.status,
          errorCode: outcome.status === "failed" ? outcome.code : null,
          errorMessage:
            outcome.status === "failed" ? outcome.error : null,
        };

        try {
          if (existingEvent?.status === "failed") {
            await tx
              .update(posSyncEvents)
              .set(eventStatus)
              .where(eq(posSyncEvents.id, existingEvent.id));
          } else {
            await tx.insert(posSyncEvents).values({
              syncEventId: event.eventId,
              orgId: auth.orgId,
              deviceId: auth.deviceId,
              eventType: event.type,
              entityLocalId: this.entityLocalId(event),
              ...eventStatus,
            });
          }
        } catch (err: unknown) {
          if (isSyncEventUniqueViolation(err)) {
            throw new SyncEventDuplicateError();
          }
          throw err;
        }

        if (outcome.status === "failed") {
          return outcome;
        }
        return { status: outcome.status };
      });
    } catch (err: unknown) {
      if (err instanceof SyncEventDuplicateError) {
        return { status: "duplicate" };
      }
      const message = err instanceof Error ? err.message : "Unknown error";
      return { status: "failed", code: "server_error", error: message };
    }
  }

  private async receiptIdentityAck(
    event: PosSyncEvent,
    auth: PosDeviceAuthContext,
    outcome: {
      status: "accepted" | "duplicate";
      cloudReceiptId?: string;
      localReceiptId?: string;
    },
  ): Promise<PosSyncReceiptIdentityAck | undefined> {
    if (event.type !== "receipt") return undefined;
    const localReceiptId =
      outcome.localReceiptId ||
      (event.payload as PosSyncReceiptPayload).localReceiptId;
    if (!localReceiptId) return undefined;
    const cloudReceiptId =
      outcome.cloudReceiptId ||
      (await this.findOwnedReceiptId(auth, localReceiptId));
    if (!cloudReceiptId) return undefined;
    return {
      eventId: event.eventId,
      localReceiptId,
      cloudReceiptId,
    };
  }

  private async findOwnedReceiptId(
    auth: PosDeviceAuthContext,
    localReceiptId: string,
  ): Promise<string | null> {
    const [row] = await db
      .select({ id: posReceipts.id })
      .from(posReceipts)
      .where(
        and(
          eq(posReceipts.orgId, auth.orgId),
          eq(posReceipts.deviceId, auth.deviceId),
          eq(posReceipts.localReceiptId, localReceiptId),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  private async loadReceiptIdentitiesForEvents(
    auth: PosDeviceAuthContext,
    events: PosSyncEvent[],
  ): Promise<PosSyncReceiptIdentityAck[]> {
    const identities: PosSyncReceiptIdentityAck[] = [];
    for (const event of events) {
      if (event.type !== "receipt") continue;
      const localReceiptId = (event.payload as PosSyncReceiptPayload).localReceiptId;
      if (!localReceiptId) continue;
      const cloudReceiptId = await this.findOwnedReceiptId(auth, localReceiptId);
      if (!cloudReceiptId) continue;
      identities.push({
        eventId: event.eventId,
        localReceiptId,
        cloudReceiptId,
      });
    }
    return identities;
  }

  private entityLocalId(event: PosSyncEvent): string | null {
    if (event.type === "order") {
      return (event.payload as PosSyncOrderPayload).localOrderId;
    }
    if (event.type === "receipt") {
      return (event.payload as PosSyncReceiptPayload).localReceiptId;
    }
    if (event.type === "receipt_event") {
      return (event.payload as PosSyncReceiptEventPayload).localReceiptId;
    }
    if (event.type === "shift") {
      return (event.payload as PosSyncShiftPayload).localShiftId;
    }
    if (event.type === "channel") {
      return (event.payload as PosSyncChannelPayload).channelId;
    }
    // payment and payment_method_correction: the local payment id.
    return (event.payload as PosSyncPaymentPayload).localPaymentId;
  }

  private async ensureReceiptIdentities(
    response: PosSyncBatchResponse,
    request: PosSyncBatchRequest,
    auth: PosDeviceAuthContext,
  ): Promise<PosSyncBatchResponse> {
    const hasReceiptEvents = request.events.some((event) => event.type === "receipt");
    if (!hasReceiptEvents) {
      return {
        ...response,
        receiptIdentities: response.receiptIdentities ?? [],
      };
    }
    if (response.receiptIdentities?.length) return response;
    const receiptIdentities = await this.loadReceiptIdentitiesForEvents(
      auth,
      request.events,
    );
    return { ...response, receiptIdentities };
  }

  private async duplicateFinancialEvent(
    event: PosSyncEvent,
    auth: PosDeviceAuthContext,
    businessCurrency: string | null,
    stationCode: string | null,
  ): Promise<
    | {
        status: "accepted" | "duplicate";
        receiptIdentity?: PosSyncReceiptIdentityAck;
      }
    | { status: "failed"; code: string; error: string }
  > {
    if (
      event.type === "channel" ||
      event.type === "receipt_event" ||
      // PROVIDER.PAYMENT.METHOD.SYNC.1 — a known correction id was already
      // decided (applied, or answered duplicate); a resend changes nothing.
      event.type === "payment_method_correction"
    ) {
      return { status: "duplicate" };
    }
    if (event.type === "order") {
      return this.conflictOrDuplicateOrder(
        event.payload as PosSyncOrderPayload,
        auth,
        businessCurrency,
      );
    }
    if (event.type === "receipt") {
      const check = await this.conflictOrDuplicateReceipt(
        event.payload as PosSyncReceiptPayload,
        auth,
        businessCurrency,
        stationCode,
      );
      if (check.status === "failed") return check;
      if ("cloudReceiptId" in check && check.cloudReceiptId) {
        await this.attachPresentationToExisting(
          event.payload as PosSyncReceiptPayload,
          auth,
          check.cloudReceiptId,
        );
      }
      return {
        status: check.status,
        receiptIdentity: await this.receiptIdentityAck(event, auth, check),
      };
    }
    if (event.type === "payment") {
      return this.conflictOrDuplicatePayment(
        event.payload as PosSyncPaymentPayload,
        auth,
        businessCurrency,
      );
    }
    if (event.type === "shift") {
      return this.conflictOrDuplicateShift(
        event.payload as PosSyncShiftPayload,
        auth,
        businessCurrency,
      );
    }
    return { status: "duplicate" };
  }

  private financialConflict(entity: string) {
    return {
      status: "failed" as const,
      code: "financial_conflict",
      error: `${entity} was already synced with different financial data.`,
    };
  }

  private financialVersionConflict() {
    return {
      status: "failed" as const,
      code: "financial_version_conflict",
      error:
        "Receipt was already synced with a different or unknown financialCalculationVersion.",
    };
  }

  private originalLinesConflict() {
    return {
      status: "failed" as const,
      code: "financial_conflict",
      error: "Receipt was already synced with different original line financials.",
    };
  }

  private validateVersion2OriginalLines(payload: PosSyncReceiptPayload) {
    if (payload.financialCalculationVersion !== FINANCIAL_CALCULATION_VERSION.INCLUSIVE) {
      return { ok: true as const, lines: payload.originalLines ?? [] };
    }
    const parsed = [];
    for (const line of payload.originalLines ?? []) {
      const result = validateOriginalLineFinancial(
        {
          lineIndex: line.lineIndex,
          originalLineId: line.originalLineId,
          sku: line.sku,
          productName: line.productName,
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceCents,
          preDiscountGrossMinor: line.preDiscountGrossCents,
          itemDiscountMinor: line.itemDiscountCents,
          allocatedCartDiscountMinor: line.cartDiscountCents,
          finalGrossMinor: line.finalGrossCents,
          taxMinor: line.taxCents,
          netMinor: line.netCents,
          taxRateBps: line.taxRateBps,
        },
        { requireInclusiveVat: true },
      );
      if (!result.ok) {
        return {
          ok: false as const,
          status: "failed" as const,
          code: "invalid_payload",
          error: result.message,
        };
      }
      parsed.push(result);
    }
    const reconciled = validateOriginalReceiptFinancials(parsed, {
      grossMinor: payload.grossCents,
      netMinor: payload.netCents,
      taxMinor: payload.taxCents ?? 0,
    });
    if (!reconciled.ok) {
      return {
        ok: false as const,
        status: "failed" as const,
        code: "invalid_payload",
        error: reconciled.message,
      };
    }
    return { ok: true as const, lines: payload.originalLines ?? [] };
  }

  /**
   * REPORTS.PRODUCT.IDENTITY.1 — the catalog product ids of the incoming lines
   * that are catalog products of the device's organization. Soft-deleted
   * products still count: the sale was recorded while the product existed, and
   * its identity must stay stable in reports. Unknown, foreign-organization or
   * malformed ids are left out (the line is stored with NULL), and a failed
   * lookup stores every line with NULL: catalog identity never rejects or loses
   * a completed sale.
   */
  private async verifiedCatalogProductIds(
    orgId: string,
    lines: PosSyncReceiptOriginalLinePayload[],
  ): Promise<Set<string>> {
    const candidates = [
      ...new Set(
        lines
          .map((line) => parseCatalogProductId(line.catalogProductId))
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (candidates.length === 0) return new Set();
    try {
      const rows = await db
        .select({ id: catalogProducts.id })
        .from(catalogProducts)
        .where(and(eq(catalogProducts.orgId, orgId), inArray(catalogProducts.id, candidates)));
      return new Set(rows.map((row) => row.id.toLowerCase()));
    } catch (err) {
      console.warn("[pos-sync] catalog product identity not verified", {
        reason: err instanceof Error ? err.message : "unknown",
      });
      return new Set();
    }
  }

  private async loadStoredOriginalLines(receiptId: string) {
    return db
      .select({
        lineIndex: posReceiptOriginalLines.lineIndex,
        originalLineId: posReceiptOriginalLines.originalLineId,
        sku: posReceiptOriginalLines.sku,
        productName: posReceiptOriginalLines.productName,
        quantity: posReceiptOriginalLines.quantity,
        unitPriceCents: posReceiptOriginalLines.unitPriceCents,
        preDiscountGrossCents: posReceiptOriginalLines.preDiscountGrossCents,
        itemDiscountCents: posReceiptOriginalLines.itemDiscountCents,
        cartDiscountCents: posReceiptOriginalLines.cartDiscountCents,
        finalGrossCents: posReceiptOriginalLines.finalGrossCents,
        taxCents: posReceiptOriginalLines.taxCents,
        netCents: posReceiptOriginalLines.netCents,
        taxRateBps: posReceiptOriginalLines.taxRateBps,
      })
      .from(posReceiptOriginalLines)
      .where(eq(posReceiptOriginalLines.receiptId, receiptId));
  }

  private async upsertEntity(
    event: PosSyncEvent,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
    stationCode: string | null,
  ): Promise<
    | { status: "accepted" | "duplicate" }
    | { status: "failed"; code: string; error: string }
  > {
    if (event.type === "order") {
      return this.upsertOrder(
        event.payload as PosSyncOrderPayload,
        auth,
        batchId,
        businessCurrency,
      );
    }
    if (event.type === "receipt") {
      return this.upsertReceipt(
        event.payload as PosSyncReceiptPayload,
        auth,
        batchId,
        businessCurrency,
        stationCode,
      );
    }
    if (event.type === "receipt_event") {
      return this.appendReceiptEvent(
        event.payload as PosSyncReceiptEventPayload,
        auth,
        batchId,
      );
    }
    if (event.type === "shift") {
      return this.upsertShift(
        event.payload as PosSyncShiftPayload,
        auth,
        batchId,
        businessCurrency,
      );
    }
    if (event.type === "channel") {
      return channelSyncService.processChannelEvent(
        event.payload as PosSyncChannelPayload,
        auth,
        batchId,
      );
    }
    if (event.type === "payment_method_correction") {
      return this.correctPaymentMethod(
        event.eventId,
        event.payload as PosSyncPaymentMethodCorrectionPayload,
        auth,
        batchId,
        businessCurrency,
      );
    }
    return this.upsertPayment(
      event.payload as PosSyncPaymentPayload,
      auth,
      batchId,
      businessCurrency,
    );
  }

  private orderProviderFields(
    payload: PosSyncOrderPayload,
    existingPaymentStatus?: string | null,
  ) {
    const normalizedIncoming = normalizeProviderSyncOrderPayment({
      platform: payload.platform,
      paymentStatus: payload.paymentStatus,
      providerOrderId: payload.providerOrderId,
      localOrderId: payload.localOrderId,
    });

    traceProviderOrderStage(payload.localOrderId, "pos_sync_order_before_db", {
      localOrderId: payload.localOrderId,
      providerOrderId: payload.providerOrderId ?? null,
      platform: payload.platform ?? null,
      source: "pos_sync_batch",
      paymentStatus: normalizedIncoming,
      incomingPaymentStatus: payload.paymentStatus ?? null,
    });

    return {
      platform: payload.platform ?? null,
      providerOrderId: payload.providerOrderId ?? null,
      customerName: payload.customerName ?? null,
      customerPhone: payload.customerPhone ?? null,
      customerEmail: payload.customerEmail ?? null,
      deliveryAddress: payload.deliveryAddress ?? null,
      customerNote: payload.customerNote ?? null,
      paymentStatus: mergePaymentStatusForSync(
        existingPaymentStatus,
        normalizedIncoming,
      ),
    };
  }

  private async findExistingOrderSnapshot(
    auth: PosDeviceAuthContext,
    localOrderId: string,
  ): Promise<OrderSnapshot | null> {
    const [row] = await db
      .select(orderSnapshotColumns)
      .from(posOrders)
      .where(
        and(
          eq(posOrders.orgId, auth.orgId),
          eq(posOrders.deviceId, auth.deviceId),
          eq(posOrders.localOrderId, localOrderId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * EMP.1e.FIX.2 — online (provider) orders are shared by all registers of the
   * organization: a register that pulled an order from another register
   * updates the owner's row instead of creating its own copy. Resolved by
   * organization + local order id among provider orders only.
   */
  private async resolveOrderTarget(
    auth: PosDeviceAuthContext,
    payload: PosSyncOrderPayload,
  ): Promise<
    | { kind: "found"; snapshot: OrderSnapshot }
    | { kind: "none" }
    | { kind: "ambiguous" }
  > {
    const own = await this.findExistingOrderSnapshot(auth, payload.localOrderId);
    if (own) return { kind: "found", snapshot: own };
    if (!isProviderOrderPayload(payload)) return { kind: "none" };
    const shared = await db
      .select(orderSnapshotColumns)
      .from(posOrders)
      .where(
        and(
          eq(posOrders.orgId, auth.orgId),
          eq(posOrders.localOrderId, payload.localOrderId),
          sql`nullif(trim(coalesce(${posOrders.platform}, '')), '') is not null`,
        ),
      )
      .limit(2);
    if (shared.length === 0) return { kind: "none" };
    if (shared.length > 1) return { kind: "ambiguous" };
    return { kind: "found", snapshot: shared[0] };
  }

  private async conflictOrDuplicateOrder(
    payload: PosSyncOrderPayload,
    auth: PosDeviceAuthContext,
    businessCurrency: string | null,
  ) {
    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    const existing = await this.findExistingOrderSnapshot(
      auth,
      payload.localOrderId,
    );
    if (!existing) return { status: "duplicate" as const };
    if (
      existing.totalCents !== payload.totalCents ||
      existing.currency !== currencyResult.currency
    ) {
      return this.financialConflict("Order");
    }
    return { status: "duplicate" as const };
  }

  // Serialize creation and manual settlement of the same device-local order.
  // Otherwise concurrent transactions can each miss the other's uncommitted row.
  private async lockOrderSettlement(tx: Pick<typeof db, "execute">, auth: PosDeviceAuthContext, localOrderId: string) {
    const key = JSON.stringify([auth.orgId, auth.deviceId, localOrderId]);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
  }

  private async upsertOrder(
    payload: PosSyncOrderPayload,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
    options: { knownEvent?: boolean } = {},
  ) {
    const soldAt = parseIsoDate(payload.soldAt, "soldAt");
    if (!soldAt) {
      return {
        status: "failed" as const,
        code: "invalid_payload",
        error: "soldAt is invalid",
      };
    }

    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    if (!isPosMoneyInteger(payload.totalCents)) {
      return {
        status: "failed" as const,
        code: "invalid_amount",
        error: "totalCents must be an integer within PostgreSQL int32 limits.",
      };
    }

    const target = await this.resolveOrderTarget(auth, payload);
    if (target.kind === "ambiguous") {
      return {
        status: "failed" as const,
        code: "ORDER_AMBIGUOUS",
        error: "Several registers hold this online order; the update was not applied.",
      };
    }
    const existingSnapshot = target.kind === "found" ? target.snapshot : null;
    if (options.knownEvent && !existingSnapshot) {
      // Known event id but no order to update: never report it as applied.
      return {
        status: "failed" as const,
        code: "ORDER_NOT_FOUND",
        error: "The order for this event was not found; the update was not applied.",
      };
    }
    const mergedStatus = mergeOrderStatusForSync(
      existingSnapshot?.status,
      payload.status ?? "closed",
    );
    const providerFields = this.orderProviderFields(
      payload,
      existingSnapshot?.paymentStatus,
    );

    // EMP.1e — a POS cancellation (transition to cancelled) needs an employee
    // session of this device holding orders.cancel_unpaid, and the order must
    // be unpaid. Re-syncing an already cancelled order is unaffected.
    const isCancelled = (s: string | null | undefined) =>
      ["cancelled", "canceled"].includes(String(s ?? "").trim().toLowerCase());
    let cancelAuth: { employeeId: string; sessionId: string; cancelledAt: string } | null = null;
    if (isCancelled(mergedStatus) && !isCancelled(existingSnapshot?.status)) {
      if (
        String(existingSnapshot?.paymentStatus ?? "").toLowerCase() === "paid" ||
        String(providerFields.paymentStatus ?? "").toLowerCase() === "paid"
      ) {
        return {
          status: "failed" as const,
          code: "CANCEL_PAID_ORDER",
          error: "Paid orders cannot be cancelled; use a refund.",
        };
      }
      // EMP.1e.FIX.1 — only open orders (new/accepted/ready) can be cancelled;
      // a completed or delivered order is never reopened as cancelled.
      if (existingSnapshot && getOrderStatusRank(existingSnapshot.status) >= getOrderStatusRank("closed")) {
        return {
          status: "failed" as const,
          code: "CANCEL_COMPLETED_ORDER",
          error: "Completed orders cannot be cancelled.",
        };
      }
      const decision = await authorizeOrderCancellation(
        { auth, localOrderId: payload.localOrderId, attestation: payload.cancellation },
        this.orderCancelDeps,
      );
      if (!decision.ok) {
        return { status: "failed" as const, code: decision.code, error: decision.error };
      }
      cancelAuth = {
        employeeId: decision.employeeId,
        sessionId: decision.sessionId,
        cancelledAt: decision.cancelledAt,
      };
    }
    const recordCancellation = async (executor: Pick<typeof db, "insert">) => {
      if (!cancelAuth) return;
      await this.orderCancelDeps.recordCancellation(
        {
          orgId: auth.orgId,
          licenseId: auth.licenseId,
          deviceId: auth.deviceId,
          orderDeviceId: existingSnapshot?.deviceId ?? auth.deviceId,
          localOrderId: payload.localOrderId,
          ...cancelAuth,
        },
        executor,
      );
    };

    if (payload.lines?.length) {
      for (const line of payload.lines) {
        if (
          !isPosMoneyInteger(line.unitPriceCents) ||
          !isPosMoneyInteger(line.lineTotalCents)
        ) {
          return {
            status: "failed" as const,
            code: "invalid_amount",
            error: "Order line money amounts must be integer minor units.",
          };
        }
      }
    }

    if (existingSnapshot) {
      if (
        existingSnapshot.totalCents !== payload.totalCents ||
        existingSnapshot.currency !== currencyResult.currency
      ) {
        return this.financialConflict("Order");
      }
      const norm = (s: string | null | undefined) => String(s ?? "").trim().toLowerCase();
      if (
        options.knownEvent &&
        norm(mergedStatus) === norm(existingSnapshot.status) &&
        norm(providerFields.paymentStatus) === norm(existingSnapshot.paymentStatus)
      ) {
        // Known event, stale or unchanged status: nothing to apply.
        return { status: "duplicate" as const };
      }
      // EMP.1e.FIX.2 — update the resolved row (own or shared owner row; the
      // owner device is preserved). Fields the payload omits keep their value.
      const orderWhere = and(
        eq(posOrders.orgId, auth.orgId),
        eq(posOrders.id, existingSnapshot.id),
      );
      const orderUpdate = {
        status: mergedStatus,
        syncBatchId: batchId,
        updatedAt: new Date(),
        ...withoutEmptyFields(providerFields),
      };
      if (cancelAuth) {
        // EMP.1e.FIX.1 — cancellation and its audit event commit together.
        // The conditional update makes concurrent or repeated cancellations
        // record exactly one audit event: the row lock serializes them and
        // only the request that actually changes the status records it.
        return db.transaction(async (tx) => {
          const changed = await tx
            .update(posOrders)
            .set(orderUpdate)
            .where(
              and(
                orderWhere,
                sql`lower(coalesce(${posOrders.status}, '')) not in ('cancelled', 'canceled')`,
                sql`lower(coalesce(${posOrders.paymentStatus}, '')) is distinct from 'paid'`,
              ),
            )
            .returning({ id: posOrders.id });
          if (changed.length === 0) {
            // Another request won: already cancelled (duplicate) or paid meanwhile.
            const [current] = await tx
              .select({ paymentStatus: posOrders.paymentStatus, status: posOrders.status })
              .from(posOrders)
              .where(orderWhere)
              .limit(1);
            if (current && !isCancelled(current.status) && norm(current.paymentStatus) === "paid") {
              return {
                status: "failed" as const,
                code: "CANCEL_PAID_ORDER",
                error: "Paid orders cannot be cancelled; use a refund.",
              };
            }
            return { status: "duplicate" as const };
          }
          await recordCancellation(tx);
          return { status: "accepted" as const };
        });
      }
      await db.update(posOrders).set(orderUpdate).where(orderWhere);
      return { status: "accepted" as const };
    }

    try {
      const inserted = await db.transaction(async (tx) => {
        await this.lockOrderSettlement(tx, auth, payload.localOrderId);
        const settled = await tx.execute(sql`select 1 from ${posSalePayments}
          where ${posSalePayments.orgId} = ${auth.orgId}
            and ${posSalePayments.deviceId} = ${auth.deviceId}
            and ${posSalePayments.localOrderId} = ${payload.localOrderId}
            and lower(trim(${posSalePayments.method})) in ('cash', 'card')
          having count(*) > 0
            and bool_and(${posSalePayments.currency} = ${currencyResult.currency})
            and sum(${posSalePayments.amountCents}) = ${payload.totalCents}`);
        if (settled.length && isCancelled(mergedStatus)) {
          return { status: "failed" as const, code: "CANCEL_PAID_ORDER", error: "Paid orders cannot be cancelled; use a refund." };
        }
        const [order] = await tx
          .insert(posOrders)
          .values({
            orgId: auth.orgId,
            customerId: auth.customerId,
            deviceId: auth.deviceId,
            localOrderId: payload.localOrderId,
            status: mergedStatus,
            totalCents: payload.totalCents,
            currency: currencyResult.currency,
            soldAt,
            syncBatchId: batchId,
            ...providerFields,
            paymentStatus: settled.length ? "paid" : providerFields.paymentStatus,
          })
          .returning();

        if (payload.lines?.length) {
          await tx.insert(posOrderLines).values(
            payload.lines.map((line) => ({
              orderId: order.id,
              orgId: auth.orgId,
              lineIndex: line.lineIndex,
              productName: line.productName ?? null,
              sku: line.sku ?? null,
              quantity: String(line.quantity),
              unitPriceCents: line.unitPriceCents,
              lineTotalCents: line.lineTotalCents,
              taxRateBps: line.taxRateBps ?? null,
            })),
          );
        }

        await recordCancellation(tx);
        return { status: "accepted" as const };
      });
      return inserted;
    } catch (err: unknown) {
      if (isUniqueViolation(err)) {
        return this.conflictOrDuplicateOrder(payload, auth, businessCurrency);
      }
      throw err;
    }
  }

  private async conflictOrDuplicateReceipt(
    payload: PosSyncReceiptPayload,
    auth: PosDeviceAuthContext,
    businessCurrency: string | null,
    stationCode: string | null,
  ) {
    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    const numberCheck = this.validateIncomingReceiptNumber(
      payload.receiptNumber,
      stationCode,
    );
    if ("status" in numberCheck) return numberCheck;
    const [existing] = await db
      .select({
        id: posReceipts.id,
        netCents: posReceipts.netCents,
        taxCents: posReceipts.taxCents,
        grossCents: posReceipts.grossCents,
        currency: posReceipts.currency,
        receiptNumber: posReceipts.receiptNumber,
        financialCalculationVersion: posReceipts.financialCalculationVersion,
      })
      .from(posReceipts)
      .where(
        and(
          eq(posReceipts.orgId, auth.orgId),
          eq(posReceipts.deviceId, auth.deviceId),
          eq(posReceipts.localReceiptId, payload.localReceiptId),
        ),
      )
      .limit(1);
    if (!existing) return { status: "duplicate" as const };
    const taxCents = payload.taxCents ?? 0;
    if (
      existing.netCents !== payload.netCents ||
      existing.taxCents !== taxCents ||
      existing.grossCents !== payload.grossCents ||
      existing.currency !== currencyResult.currency
    ) {
      return this.financialConflict("Receipt");
    }
    const storedVersion = isKnownFinancialCalculationVersion(
      existing.financialCalculationVersion,
    )
      ? existing.financialCalculationVersion
      : null;
    const incomingVersion = payload.financialCalculationVersion;
    if (incomingVersion != null) {
      if (storedVersion == null || storedVersion !== incomingVersion) {
        return this.financialVersionConflict();
      }
    }
    if (
      storedVersion === FINANCIAL_CALCULATION_VERSION.INCLUSIVE &&
      payload.originalLines
    ) {
      const incomingLines = this.validateVersion2OriginalLines(payload);
      if (!incomingLines.ok) return incomingLines;
      const storedLines = await this.loadStoredOriginalLines(existing.id);
      if (!originalLinesMatch(storedLines, incomingLines.lines)) {
        return this.originalLinesConflict();
      }
    }
    if (
      existing.receiptNumber &&
      payload.receiptNumber &&
      existing.receiptNumber !== payload.receiptNumber
    ) {
      return this.receiptNumberConflict(
        "Receipt was already synced with a different receipt number.",
      );
    }
    return {
      status: "duplicate" as const,
      cloudReceiptId: existing.id,
      localReceiptId: payload.localReceiptId,
    };
  }

  private async upsertReceipt(
    payload: PosSyncReceiptPayload,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
    stationCode: string | null,
  ) {
    const soldAt = parseIsoDate(payload.soldAt, "soldAt");
    if (!soldAt) {
      return {
        status: "failed" as const,
        code: "invalid_payload",
        error: "soldAt is invalid",
      };
    }

    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    const taxCents = payload.taxCents ?? 0;
    if (
      !isPosMoneyInteger(payload.netCents) ||
      !isPosMoneyInteger(taxCents) ||
      !isPosMoneyInteger(payload.grossCents)
    ) {
      return {
        status: "failed" as const,
        code: "invalid_amount",
        error: "Receipt money amounts must be integer minor units.",
      };
    }
    const originalLines = this.validateVersion2OriginalLines({
      ...payload,
      taxCents,
    });
    if (!originalLines.ok) return originalLines;

    const numberCheck = this.validateIncomingReceiptNumber(
      payload.receiptNumber,
      stationCode,
    );
    if ("status" in numberCheck) return numberCheck;

    const existingCheck = await this.conflictOrDuplicateReceipt(
      payload,
      auth,
      businessCurrency,
      stationCode,
    );
    if (existingCheck.status === "failed") return existingCheck;
    if (existingCheck.status === "duplicate") {
      const [existing] = await db
        .select({
          id: posReceipts.id,
          receiptNumber: posReceipts.receiptNumber,
        })
        .from(posReceipts)
        .where(
          and(
            eq(posReceipts.orgId, auth.orgId),
            eq(posReceipts.deviceId, auth.deviceId),
            eq(posReceipts.localReceiptId, payload.localReceiptId),
          ),
        )
        .limit(1);
      if (existing) {
        await db
          .update(posReceipts)
          .set({
            localOrderId: payload.localOrderId ?? null,
            receiptNumber: existing.receiptNumber ?? payload.receiptNumber ?? null,
            fiscalStatus: payload.fiscalStatus ?? "pending",
            syncBatchId: batchId,
            updatedAt: new Date(),
          })
          .where(eq(posReceipts.id, existing.id));
        // EMP.SALES.1 — a retry may complete a missing attribution; it can
        // never replace the seller already recorded (deterministic event id).
        const attribution = await this.verifiedSaleAttribution(payload, auth);
        if (attribution) {
          await this.recordSaleCreated(db, {
            auth,
            receiptId: existing.id,
            receiptNumber: existing.receiptNumber ?? payload.receiptNumber ?? null,
            soldAt,
            batchId,
            stationCode,
            attribution,
          });
        }
        await this.attachPresentationToExisting(payload, auth, existing.id);
        return {
          status: "accepted" as const,
          cloudReceiptId: existing.id,
          localReceiptId: payload.localReceiptId,
        };
      }
    }

    const attribution = await this.verifiedSaleAttribution(payload, auth);
    const verifiedCatalogIds = await this.verifiedCatalogProductIds(
      auth.orgId,
      originalLines.lines,
    );

    try {
      const inserted = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(posReceipts)
          .values({
            orgId: auth.orgId,
            customerId: auth.customerId,
            deviceId: auth.deviceId,
            localReceiptId: payload.localReceiptId,
            localOrderId: payload.localOrderId ?? null,
            receiptNumber: payload.receiptNumber ?? null,
            netCents: payload.netCents,
            taxCents,
            grossCents: payload.grossCents,
            financialCalculationVersion: payload.financialCalculationVersion ?? null,
            currency: currencyResult.currency,
            soldAt,
            fiscalStatus: payload.fiscalStatus ?? "pending",
            status: DEFAULT_RECEIPT_STATUS,
            syncBatchId: batchId,
          })
          .returning({ id: posReceipts.id });
        if (
          row &&
          payload.financialCalculationVersion === FINANCIAL_CALCULATION_VERSION.INCLUSIVE &&
          originalLines.lines.length
        ) {
          await tx.insert(posReceiptOriginalLines).values(
            originalLines.lines.map((line) => ({
              orgId: auth.orgId,
              receiptId: row.id,
              lineIndex: line.lineIndex,
              originalLineId: line.originalLineId ?? null,
              sku: line.sku ?? null,
              catalogProductId: (() => {
                const id = parseCatalogProductId(line.catalogProductId);
                return id && verifiedCatalogIds.has(id) ? id : null;
              })(),
              productName: line.productName ?? null,
              quantity: String(line.quantity),
              unitPriceCents: line.unitPriceCents,
              preDiscountGrossCents: line.preDiscountGrossCents,
              itemDiscountCents: line.itemDiscountCents,
              cartDiscountCents: line.cartDiscountCents,
              finalGrossCents: line.finalGrossCents,
              taxCents: line.taxCents,
              netCents: line.netCents,
              taxRateBps: line.taxRateBps,
            })),
          );
        }
        if (row && payload.presentation && payload.presentationSha256) {
          // Savepoint: a presentation failure never rolls back the sale.
          try {
            await tx.transaction(async (sp) => {
              await storeReceiptPresentationOnce(sp, {
                orgId: auth.orgId,
                receiptId: row.id,
                sourceDeviceId: auth.deviceId,
                presentation: {
                  ok: true,
                  value: payload.presentation!,
                  sha256: payload.presentationSha256!,
                },
              });
            });
          } catch (err) {
            console.warn("[pos-sync] receipt presentation not stored", {
              receiptId: row.id,
              reason: err instanceof Error ? err.message : "unknown",
            });
          }
        }
        if (row && attribution) {
          await this.recordSaleCreated(tx, {
            auth,
            receiptId: row.id,
            receiptNumber: payload.receiptNumber ?? null,
            soldAt,
            batchId,
            stationCode,
            attribution,
          });
        }
        return row;
      });
      const cloudReceiptId = inserted?.id;
      return cloudReceiptId
        ? {
            status: "accepted" as const,
            cloudReceiptId,
            localReceiptId: payload.localReceiptId,
          }
        : { status: "accepted" as const };
    } catch (err: unknown) {
      if (isReceiptNumberUniqueViolation(err)) {
        return this.receiptNumberConflict(
          "Receipt number is already used by another sale in this organization.",
        );
      }
      if (isUniqueViolation(err)) {
        const existingCheck = await this.conflictOrDuplicateReceipt(
          payload,
          auth,
          businessCurrency,
          stationCode,
        );
        if (existingCheck.status === "failed") return existingCheck;
        const [existing] = await db
          .select({ id: posReceipts.id })
          .from(posReceipts)
          .where(
            and(
              eq(posReceipts.orgId, auth.orgId),
              eq(posReceipts.deviceId, auth.deviceId),
              eq(posReceipts.localReceiptId, payload.localReceiptId),
            ),
          )
          .limit(1);
        if (existing) {
          if (existingCheck.status === "failed") return existingCheck;
          return {
            status: existingCheck.status,
            cloudReceiptId: existing.id,
            localReceiptId: payload.localReceiptId,
          };
        }
        if (parseStationReceiptNumber(payload.receiptNumber)) {
          return this.receiptNumberConflict(
            "Receipt number is already used by another sale in this organization.",
          );
        }
        return existingCheck;
      }
      throw err;
    }
  }

  /**
   * RECEIPT.PRESENTATION.CLOUD.1 — a retried / duplicate receipt event may add
   * a missing presentation once; an existing one is never changed. When a row
   * is added, the receipt's updatedAt moves so other stations pull it again
   * (no financial column changes). Failures never affect the sync outcome.
   */
  private async attachPresentationToExisting(
    payload: PosSyncReceiptPayload,
    auth: PosDeviceAuthContext,
    receiptId: string,
  ): Promise<void> {
    if (!payload.presentation || !payload.presentationSha256) return;
    try {
      const outcome = await storeReceiptPresentationOnce(db, {
        orgId: auth.orgId,
        receiptId,
        sourceDeviceId: auth.deviceId,
        presentation: { ok: true, value: payload.presentation, sha256: payload.presentationSha256 },
      });
      if (outcome === "stored") {
        await db
          .update(posReceipts)
          .set({ updatedAt: new Date() })
          .where(and(eq(posReceipts.id, receiptId), eq(posReceipts.orgId, auth.orgId)));
      }
    } catch (err) {
      console.warn("[pos-sync] receipt presentation not stored", {
        receiptId,
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  /** EMP.SALES.1 — verified seller of a synced sale, or null (unknown). */
  private async verifiedSaleAttribution(
    payload: PosSyncReceiptPayload,
    auth: PosDeviceAuthContext,
  ): Promise<VerifiedSaleAttribution | null> {
    if (!payload.soldBy) return null;
    const result = await verifySaleAttribution({
      auth,
      localReceiptId: payload.localReceiptId,
      soldAt: payload.soldAt,
      attestation: payload.soldBy,
    });
    return result.status === "verified" ? result.attribution : null;
  }

  /**
   * EMP.SALES.1 — server-authored `created` event carrying the verified seller.
   * Idempotent: one per receipt, never overwritten, no financial fields.
   */
  private async recordSaleCreated(
    executor: Pick<typeof db, "select" | "insert">,
    input: {
      auth: PosDeviceAuthContext;
      receiptId: string;
      receiptNumber: string | null;
      soldAt: Date;
      batchId: string;
      stationCode: string | null;
      attribution: VerifiedSaleAttribution;
    },
  ) {
    const [existingCreated] = await executor
      .select({ id: posReceiptEvents.id })
      .from(posReceiptEvents)
      .where(
        and(
          eq(posReceiptEvents.receiptId, input.receiptId),
          eq(posReceiptEvents.eventType, RECEIPT_EVENT_TYPES.CREATED),
        ),
      )
      .limit(1);
    if (existingCreated) return;
    await executor
      .insert(posReceiptEvents)
      .values({
        orgId: input.auth.orgId,
        customerId: input.auth.customerId,
        deviceId: input.auth.deviceId,
        receiptId: input.receiptId,
        receiptNumber: input.receiptNumber,
        eventId: saleCreatedEventId(input.receiptId),
        eventType: RECEIPT_EVENT_TYPES.CREATED,
        occurredAt: input.soldAt,
        actor: input.attribution.displayName,
        payload: {
          attribution: {
            source: SALE_ATTRIBUTION_SOURCE,
            employeeId: input.attribution.employeeId,
            displayName: input.attribution.displayName,
            nameSource: input.attribution.nameSource,
            sessionId: input.attribution.sessionId,
            deviceId: input.auth.deviceId,
            stationCode: input.stationCode,
          },
        },
        schemaVersion: 1,
        syncBatchId: input.batchId,
      })
      .onConflictDoNothing({ target: posReceiptEvents.eventId });
  }

  private async conflictOrDuplicatePayment(
    payload: PosSyncPaymentPayload,
    auth: PosDeviceAuthContext,
    businessCurrency: string | null,
  ) {
    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    const [existing] = await db
      .select({
        amountCents: posSalePayments.amountCents,
        currency: posSalePayments.currency,
      })
      .from(posSalePayments)
      .where(
        and(
          eq(posSalePayments.orgId, auth.orgId),
          eq(posSalePayments.deviceId, auth.deviceId),
          eq(posSalePayments.localPaymentId, payload.localPaymentId),
        ),
      )
      .limit(1);
    if (!existing) return { status: "duplicate" as const };
    if (
      existing.amountCents !== payload.amountCents ||
      existing.currency !== currencyResult.currency
    ) {
      return this.financialConflict("Payment");
    }
    return { status: "duplicate" as const };
  }

  private async upsertPayment(
    payload: PosSyncPaymentPayload,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
  ) {
    const paidAt = parseIsoDate(payload.paidAt, "paidAt");
    if (!paidAt) {
      return {
        status: "failed" as const,
        code: "invalid_payload",
        error: "paidAt is invalid",
      };
    }

    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    if (!isPosMoneyInteger(payload.amountCents)) {
      return {
        status: "failed" as const,
        code: "invalid_amount",
        error: "amountCents must be an integer within PostgreSQL int32 limits.",
      };
    }

    const manualSettlement = isManualPosSettlementPayment(payload);

    try {
      await db.transaction(async (tx) => {
        if (manualSettlement && payload.localOrderId) {
          await this.lockOrderSettlement(tx, auth, payload.localOrderId);
        }
        try {
          await tx.insert(posSalePayments).values({
            orgId: auth.orgId,
            customerId: auth.customerId,
            deviceId: auth.deviceId,
            localPaymentId: payload.localPaymentId,
            localOrderId: payload.localOrderId ?? null,
            localReceiptId: payload.localReceiptId ?? null,
            method: payload.method,
            amountCents: payload.amountCents,
            currency: currencyResult.currency,
            paidAt,
            syncBatchId: batchId,
          });
        } catch (err: unknown) {
          if (!isUniqueViolation(err)) {
            throw err;
          }

          const [existing] = await tx
            .select({
              method: posSalePayments.method,
              amountCents: posSalePayments.amountCents,
              currency: posSalePayments.currency,
            })
            .from(posSalePayments)
            .where(
              and(
                eq(posSalePayments.orgId, auth.orgId),
                eq(posSalePayments.deviceId, auth.deviceId),
                eq(posSalePayments.localPaymentId, payload.localPaymentId),
              ),
            )
            .limit(1);

          if (
            existing &&
            (existing.amountCents !== payload.amountCents ||
              existing.currency !== currencyResult.currency)
          ) {
            throw Object.assign(new Error("financial_conflict"), {
              code: "financial_conflict",
            });
          }

          await tx
            .update(posSalePayments)
            .set({
              localOrderId: payload.localOrderId ?? null,
              localReceiptId: payload.localReceiptId ?? null,
              method: mergePaymentMethodForSync(existing?.method, payload.method),
              // RECEIPT.IMMUTABILITY.DB.1 — paid_at is immutable (054): the first
              // recorded value is kept, like amount and currency above.
              syncBatchId: batchId,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(posSalePayments.orgId, auth.orgId),
                eq(posSalePayments.deviceId, auth.deviceId),
                eq(posSalePayments.localPaymentId, payload.localPaymentId),
              ),
            );
        }

        if (manualSettlement && payload.localOrderId) {
          await confirmManualPosOrderPayment(tx, {
            orgId: auth.orgId,
            deviceId: auth.deviceId,
            localOrderId: payload.localOrderId,
          });
        }
      });
      return { status: "accepted" as const };
    } catch (err: unknown) {
      if (
        typeof err === "object" &&
        err &&
        "code" in err &&
        (err as { code?: string }).code === "financial_conflict"
      ) {
        return this.financialConflict("Payment");
      }
      throw err;
    }
  }

  /**
   * PROVIDER.PAYMENT.METHOD.SYNC.1 — audited cash/card correction of a
   * recorded manual provider-order payment (see paymentMethodCorrection.ts).
   */
  private async correctPaymentMethod(
    correctionId: string,
    payload: PosSyncPaymentMethodCorrectionPayload,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
  ) {
    const currencyResult = this.rejectEventCurrency(payload.currency, businessCurrency);
    if ("status" in currencyResult) return currencyResult;

    const actor = await verifyCorrectionActor({ auth, correctionId, payload });
    if (!actor.ok) {
      return {
        status: "failed" as const,
        code: "correction_not_authorized",
        error: `Payment method correction attestation rejected (${actor.reason}).`,
      };
    }

    return applyPaymentMethodCorrection({
      auth,
      correctionId,
      payload,
      currency: currencyResult.currency,
      batchId,
      actor: actor.actor,
    });
  }

  private async appendReceiptEvent(
    payload: PosSyncReceiptEventPayload,
    auth: PosDeviceAuthContext,
    batchId: string,
  ) {
    const occurredAt = parseIsoDate(payload.occurredAt, "occurredAt");
    if (!occurredAt) {
      return {
        status: "failed" as const,
        code: "invalid_payload",
        error: "occurredAt is invalid",
      };
    }

    // EMP.SALES.1 — the seller is recorded only by Cloud from a verified
    // employee-session attestation; a device cannot assert it as free text.
    if (payload.eventType === RECEIPT_EVENT_TYPES.CREATED) {
      return {
        status: "failed" as const,
        code: "created_event_server_only",
        error: "Receipt created events are recorded by Cloud from the sale attestation.",
      };
    }

    const receipt = await receiptEventService.findReceiptByLocalId(
      auth.orgId,
      auth.deviceId,
      payload.localReceiptId,
    );

    if (!receipt) {
      return {
        status: "failed" as const,
        code: "receipt_not_found",
        error: `Receipt ${payload.localReceiptId} was not found for this device.`,
      };
    }

    return receiptEventService.appendEvent({
      orgId: auth.orgId,
      customerId: auth.customerId,
      deviceId: auth.deviceId,
      receiptId: receipt.id,
      receiptNumber: payload.receiptNumber ?? receipt.receiptNumber,
      eventId: payload.eventId,
      eventType: payload.eventType,
      occurredAt,
      actor: payload.actor ?? null,
      payload: payload.payload,
      schemaVersion: payload.schemaVersion,
      syncBatchId: batchId,
    });
  }

  private async conflictOrDuplicateShift(
    payload: PosSyncShiftPayload,
    auth: PosDeviceAuthContext,
    businessCurrency: string | null,
  ) {
    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    return { status: "duplicate" as const };
  }

  private async upsertShift(
    payload: PosSyncShiftPayload,
    auth: PosDeviceAuthContext,
    batchId: string,
    businessCurrency: string | null,
  ) {
    const startedAt = parseIsoDate(payload.startedAt, "startedAt");
    if (!startedAt) {
      return {
        status: "failed" as const,
        code: "invalid_payload",
        error: "startedAt is invalid",
      };
    }

    const endedAt =
      payload.endedAt != null
        ? parseIsoDate(payload.endedAt, "endedAt")
        : null;
    if (payload.status === "closed" && !endedAt) {
      return {
        status: "failed" as const,
        code: "invalid_payload",
        error: "endedAt is invalid",
      };
    }

    const currencyResult = this.rejectEventCurrency(
      payload.currency,
      businessCurrency,
    );
    if ("status" in currencyResult) return currencyResult;
    const moneyFields = [
      payload.openingFloatMinor,
      payload.closingFloatMinor,
      payload.previousClosingFloatMinor,
    ];
    for (const amount of moneyFields) {
      if (amount != null && !isPosMoneyInteger(amount)) {
        return {
          status: "failed" as const,
          code: "invalid_amount",
          error: "Shift amounts must be integer minor units.",
        };
      }
    }

    return shiftService.upsertShiftSnapshot({
      orgId: auth.orgId,
      customerId: auth.customerId,
      deviceId: auth.deviceId,
      syncBatchId: batchId,
      localShiftId: payload.localShiftId,
      status: payload.status,
      cashier: payload.cashier ?? null,
      businessDate: payload.businessDate,
      startedAt,
      endedAt,
      openingFloatMinor: payload.openingFloatMinor,
      closingFloatMinor: payload.closingFloatMinor ?? null,
      previousClosingFloatMinor: payload.previousClosingFloatMinor ?? null,
      currency: currencyResult.currency,
      schemaVersion: payload.schemaVersion,
    });
  }
}

export const posSyncService = new PosSyncService();
