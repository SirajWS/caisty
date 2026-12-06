import { describe, expect, it } from "vitest";

import {
  isUuid,
  validateSyncBatchRequest,
} from "../validateSyncBatch.js";

const DEVICE_ID = "00000000-0000-0000-0000-000000000099";
const BATCH_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";

describe("validateSyncBatchRequest", () => {
  it("EMP.SALES.1: keeps a well-formed sale attestation (incl. name proof) and drops a malformed one", () => {
    const soldBy = {
      sessionId: "0e5a0000-0000-4000-8000-0000000000e1",
      displayName: "  Ada 	 Seller ",
      proof: "a".repeat(64),
      nameProof: "B".repeat(64),
      employeeId: "client-supplied-ignored",
    };
    const receipt = (extra: Record<string, unknown>, id: string) => ({
      eventId: id,
      type: "receipt",
      payload: {
        localReceiptId: `rcpt-${id.slice(0, 4)}`,
        netCents: 588,
        taxCents: 112,
        grossCents: 700,
        soldAt: "2026-12-06T10:00:00.000Z",
        ...extra,
      },
    });
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID, sequence: 1 },
      events: [
        receipt({ soldBy }, EVENT_ID),
        receipt({ soldBy: { ...soldBy, proof: "nope" } }, "33333333-3333-4333-8333-333333333333"),
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [kept, dropped] = result.request.events.map((e) => e.payload as Record<string, unknown>);
    expect(kept.soldBy).toEqual({
      sessionId: soldBy.sessionId,
      displayName: "Ada Seller",
      proof: "a".repeat(64),
      nameProof: "b".repeat(64),
    });
    expect(dropped).not.toHaveProperty("soldBy");
    expect(dropped.grossCents).toBe(700);
  });

  it("accepts a minimal order batch", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID, sequence: 1 },
      events: [
        {
          eventId: EVENT_ID,
          type: "order",
          payload: {
            localOrderId: "order-local-1",
            totalCents: 1250,
            soldAt: "2026-07-08T10:00:00.000Z",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events).toHaveLength(1);
      expect(result.request.batch.batchId).toBe(BATCH_ID);
    }
  });

  it("rejects missing deviceId and licenseKey", () => {
    const result = validateSyncBatchRequest({
      batch: { batchId: BATCH_ID },
      events: [],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_request");
    }
  });

  it("isolates invalid event type as a per-event ingest error", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "not-a-type",
          payload: {},
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.ingestError?.code).toBe("invalid_payload");
    }
  });

  it("accepts explicit financialCalculationVersion 1 and 2 on receipts", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-v1",
            netCents: 11340,
            taxCents: 2660,
            grossCents: 14000,
            soldAt: "2026-11-29T10:00:00.000Z",
            financialCalculationVersion: 1,
          },
        },
        {
          eventId: "33333333-3333-4333-8333-333333333333",
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-v2",
            netCents: 11765,
            taxCents: 2235,
            grossCents: 14000,
            soldAt: "2026-11-29T10:00:00.000Z",
            financialCalculationVersion: 2,
            originalLines: [
              {
                lineIndex: 0,
                quantity: 2,
                unitPriceCents: 7000,
                preDiscountGrossCents: 14000,
                itemDiscountCents: 0,
                cartDiscountCents: 0,
                finalGrossCents: 14000,
                taxCents: 2235,
                netCents: 11765,
                taxRateBps: 1900,
              },
            ],
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.events[0]?.ingestError).toBeUndefined();
    expect(result.request.events[1]?.ingestError).toBeUndefined();
    expect(
      (result.request.events[0]?.payload as { financialCalculationVersion?: number })
        .financialCalculationVersion,
    ).toBe(1);
    expect(
      (result.request.events[1]?.payload as { financialCalculationVersion?: number })
        .financialCalculationVersion,
    ).toBe(2);
  });

  it("requires reconciling originalLines for version 2 receipts", () => {
    const incomplete = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-v2",
            netCents: 11765,
            taxCents: 2235,
            grossCents: 14000,
            soldAt: "2026-11-29T10:00:00.000Z",
            financialCalculationVersion: 2,
          },
        },
      ],
    });
    expect(incomplete.ok).toBe(true);
    if (!incomplete.ok) return;
    expect(incomplete.request.events[0]?.ingestError?.code).toBe("invalid_payload");

    const complete = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-v2",
            netCents: 11765,
            taxCents: 2235,
            grossCents: 14000,
            soldAt: "2026-11-29T10:00:00.000Z",
            financialCalculationVersion: 2,
            originalLines: [
              {
                lineIndex: 0,
                originalLineId: "line-a",
                quantity: 2,
                unitPriceCents: 7000,
                preDiscountGrossCents: 14000,
                itemDiscountCents: 0,
                cartDiscountCents: 0,
                finalGrossCents: 14000,
                taxCents: 2235,
                netCents: 11765,
                taxRateBps: 1900,
              },
            ],
          },
        },
      ],
    });
    expect(complete.ok).toBe(true);
    if (!complete.ok) return;
    expect(complete.request.events[0]?.ingestError).toBeUndefined();
  });

  it("keeps an omitted financialCalculationVersion backward compatible", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-legacy-client",
            netCents: 1000,
            grossCents: 1190,
            soldAt: "2026-07-08T10:05:00.000Z",
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.events[0]?.ingestError).toBeUndefined();
    expect(result.request.events[0]?.payload).not.toHaveProperty("financialCalculationVersion");
  });

  it("isolates unknown and invalid financialCalculationVersion as ingest errors", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-unknown",
            netCents: 11765,
            taxCents: 2235,
            grossCents: 14000,
            soldAt: "2026-11-29T10:00:00.000Z",
            financialCalculationVersion: 3,
          },
        },
        {
          eventId: "33333333-3333-4333-8333-333333333333",
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-invalid-type",
            netCents: 11765,
            taxCents: 2235,
            grossCents: 14000,
            soldAt: "2026-11-29T10:00:00.000Z",
            financialCalculationVersion: "2",
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.request.events[0]?.ingestError?.code).toBe("invalid_payload");
    expect(result.request.events[1]?.ingestError?.code).toBe("invalid_payload");
  });

  it("accepts receipt and payment events", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-1",
            netCents: 1000,
            grossCents: 1190,
            soldAt: "2026-07-08T10:05:00.000Z",
          },
        },
        {
          eventId: "33333333-3333-4333-8333-333333333333",
          type: "payment",
          payload: {
            localPaymentId: "pay-1",
            method: "cash",
            amountCents: 1190,
            paidAt: "2026-07-08T10:05:01.000Z",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events).toHaveLength(2);
    }
  });

  it("accepts fractional order-line quantities without rounding", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "order",
          payload: {
            localOrderId: "order-frac-1",
            totalCents: 12500,
            currency: "TND",
            soldAt: "2026-07-08T10:00:00.000Z",
            lines: [
              {
                lineIndex: 0,
                productName: "Coffee",
                quantity: 1.25,
                unitPriceCents: 10000,
                lineTotalCents: 12500,
              },
            ],
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const payload = result.request.events[0]?.payload as {
        lines?: Array<{ quantity: number }>;
      };
      expect(payload.lines?.[0]?.quantity).toBe(1.25);
    }
  });

  it("isolates an invalid money amount in a mixed batch", () => {
    const goodEventId = "44444444-4444-4444-8444-444444444444";
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-bad-money",
            netCents: 10.5,
            grossCents: 12,
            soldAt: "2026-11-19T10:00:00.000Z",
          },
        },
        {
          eventId: goodEventId,
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-good",
            netCents: 1000,
            grossCents: 1190,
            soldAt: "2026-11-19T10:00:00.000Z",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.ingestError?.error).toMatch(/integer/i);
      expect(result.request.events[1]?.ingestError).toBeUndefined();
    }
  });

  it("isolates invalid order lines as a per-event failure instead of dropping them", () => {
    const goodEventId = "33333333-3333-4333-8333-333333333333";
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "order",
          payload: {
            localOrderId: "order-bad-line",
            totalCents: 12500,
            soldAt: "2026-07-08T10:00:00.000Z",
            lines: [
              {
                quantity: 1.2501,
                unitPriceCents: 10000,
                lineTotalCents: 12500,
              },
            ],
          },
        },
        {
          eventId: goodEventId,
          type: "order",
          payload: {
            localOrderId: "order-good",
            totalCents: 1000,
            soldAt: "2026-07-08T10:00:00.000Z",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.ingestError?.error).toMatch(/quantity/i);
      expect(result.request.events[1]?.ingestError).toBeUndefined();
    }
  });
});

describe("isUuid", () => {
  it("validates canonical UUIDs", () => {
    expect(isUuid(DEVICE_ID)).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});

const RECEIPT_EVENT_ID = "44444444-4444-4444-8444-444444444444";

describe("validateSyncBatchRequest receipt_event", () => {
  it("accepts a valid receipt_event payload", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt_event",
          payload: {
            eventId: RECEIPT_EVENT_ID,
            eventType: "created",
            localReceiptId: "rcpt-local-1",
            occurredAt: "2026-07-08T10:06:00.000Z",
            schemaVersion: 1,
            actor: "cashier-1",
            payload: { source: "pos" },
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.type).toBe("receipt_event");
    }
  });

  it("falls back to sync eventId when payload eventId is omitted", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt_event",
          payload: {
            eventType: "printed",
            localReceiptId: "rcpt-local-1",
            occurredAt: "2026-07-08T10:06:00.000Z",
            schemaVersion: 1,
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const payload = result.request.events[0]?.payload as {
        eventId?: string;
      };
      expect(payload.eventId).toBe(EVENT_ID);
    }
  });

  it("rejects unsupported receipt event types", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt_event",
          payload: {
            eventId: RECEIPT_EVENT_ID,
            eventType: "refunded",
            localReceiptId: "rcpt-local-1",
            occurredAt: "2026-07-08T10:06:00.000Z",
            schemaVersion: 1,
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.ingestError?.error).toMatch(/eventType/);
    }
  });

  it("rejects unsupported schema versions", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "receipt_event",
          payload: {
            eventId: RECEIPT_EVENT_ID,
            eventType: "created",
            localReceiptId: "rcpt-local-1",
            occurredAt: "2026-07-08T10:06:00.000Z",
            schemaVersion: 2,
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.ingestError?.error).toMatch(/schemaVersion|schema/i);
    }
  });

  it("keeps backward compatibility for batches without receipt_event", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "order",
          payload: {
            localOrderId: "order-local-1",
            totalCents: 1250,
            soldAt: "2026-07-08T10:00:00.000Z",
          },
        },
        {
          eventId: "33333333-3333-4333-8333-333333333333",
          type: "receipt",
          payload: {
            localReceiptId: "rcpt-1",
            netCents: 1000,
            grossCents: 1190,
            soldAt: "2026-07-08T10:05:00.000Z",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events.every((event) => event.type !== "receipt_event")).toBe(
        true,
      );
    }
  });
});

const SHIFT_ID = "55555555-5555-4555-8555-555555555555";

describe("validateSyncBatchRequest shift", () => {
  it("accepts an open shift event", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: SHIFT_ID,
          type: "shift",
          payload: {
            localShiftId: "shift-local-1",
            status: "open",
            cashier: "Anna",
            businessDate: "2026-07-14",
            startedAt: "2026-07-14T08:00:00.000Z",
            openingFloatMinor: 5000,
            schemaVersion: 1,
            currency: "EUR",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
  });

  it("requires endedAt for closed shift", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: SHIFT_ID,
          type: "shift",
          payload: {
            localShiftId: "shift-local-1",
            status: "closed",
            businessDate: "2026-07-14",
            startedAt: "2026-07-14T08:00:00.000Z",
            openingFloatMinor: 5000,
            schemaVersion: 1,
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.request.events[0]?.ingestError).toBeDefined();
    }
  });

  it("keeps backward compatibility for batches without shift", () => {
    const result = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: EVENT_ID,
          type: "order",
          payload: {
            localOrderId: "order-local-1",
            totalCents: 1250,
            soldAt: "2026-07-08T10:00:00.000Z",
          },
        },
      ],
    });

    expect(result.ok).toBe(true);
  });

  it("accepts valid channel upsert and delete payloads", () => {
    const upsert = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          type: "channel",
          payload: {
            op: "upsert",
            channelId: "00000000-0000-0000-0000-000000000001",
            clientUpdatedAt: "2026-07-08T10:00:00.000Z",
            name: "Thunder",
            slug: "thunder",
            providerStoreId: "S1",
            statusMap: { created: "open" },
          },
        },
      ],
    });
    expect(upsert.ok).toBe(true);

    const del = validateSyncBatchRequest({
      deviceId: DEVICE_ID,
      licenseKey: "CSTY-TEST",
      batch: { batchId: BATCH_ID },
      events: [
        {
          eventId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          type: "channel",
          payload: {
            op: "delete",
            channelId: "00000000-0000-0000-0000-000000000001",
            clientUpdatedAt: "2026-07-08T11:00:00.000Z",
          },
        },
      ],
    });
    expect(del.ok).toBe(true);
  });
});
