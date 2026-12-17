import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const mockSelect = vi.fn();
  const mockInsert = vi.fn();
  const mockUpdate = vi.fn();
  // Transaction-scoped raw SQL (advisory lock + settlement check in PosSyncService).
  const mockExecute = vi.fn();
  const cache = { hit: false as boolean, value: null as unknown };
  return { mockSelect, mockInsert, mockUpdate, mockExecute, cache };
});

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.mockSelect,
    insert: mocks.mockInsert,
    update: mocks.mockUpdate,
    transaction: async (fn: (tx: typeof mocks) => unknown) =>
      fn({
        select: mocks.mockSelect,
        insert: mocks.mockInsert,
        update: mocks.mockUpdate,
        execute: mocks.mockExecute,
      }),
  },
}));

vi.mock("../../billing/IdempotencyService.js", () => ({
  IdempotencyService: class {
    static hash() {
      return "hash";
    }
    hash() {
      return "hash";
    }
    async get() {
      return mocks.cache.hit
        ? { hit: true, value: mocks.cache.value }
        : { hit: false };
    }
    async set(_key: string, _hash: string, value: unknown) {
      mocks.cache.value = value;
    }
  },
}));

vi.mock("../../lib/receiptEventService.js", () => ({
  receiptEventService: { findReceiptByLocalId: vi.fn(), appendEvent: vi.fn() },
}));

vi.mock("../../lib/shiftService.js", () => ({
  shiftService: { upsertShiftSnapshot: vi.fn() },
}));

import { PosSyncService } from "../PosSyncService.js";

/** Literal SQL text of a drizzle `sql` template (parameters omitted). */
function sqlText(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] })?.queryChunks ?? [];
  return chunks
    .map((chunk) => {
      const value = (chunk as { value?: unknown })?.value;
      return Array.isArray(value) ? value.join("") : "";
    })
    .join("");
}

const auth = {
  orgId: "11111111-1111-1111-1111-111111111111",
  customerId: "22222222-2222-2222-2222-222222222222",
  deviceId: "33333333-3333-3333-3333-333333333333",
  licenseId: "lic-1",
};

const CLOUD_ID = "b36ed1d1-e9cd-4700-a14b-2bbdd462b49e";
const LOCAL_ID = "89fc1e74-68c3-4676-ae3e-cfe57d4a2b05";
const EVENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BATCH_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const receiptEvent = {
  eventId: EVENT_ID,
  type: "receipt" as const,
  payload: {
    localReceiptId: LOCAL_ID,
    receiptNumber: "R20261128-K20-0003",
    netCents: 11765,
    taxCents: 2235,
    grossCents: 14000,
    currency: "TND",
    soldAt: "2026-11-28T10:00:00.000Z",
  },
};

const orderEvent = {
  eventId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  type: "order" as const,
  payload: {
    localOrderId: "order-1",
    totalCents: 14000,
    currency: "TND",
    soldAt: "2026-11-28T10:00:00.000Z",
  },
};

function chainSelect(rows: unknown[]) {
  return {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  };
}

function queueSelects(rowsList: unknown[][]) {
  let i = 0;
  mocks.mockSelect.mockImplementation(() => {
    const rows = rowsList[i] ?? [];
    i += 1;
    return chainSelect(rows);
  });
}

function queueInserts(
  kinds: Array<"batch" | "receipt" | "order" | "event" | "conflict">,
) {
  let i = 0;
  mocks.mockInsert.mockImplementation(() => {
    const kind = kinds[i] ?? "event";
    i += 1;
    if (kind === "conflict") {
      return {
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockRejectedValue({
            code: "23505",
            constraint: "uq_pos_receipts_org_device_local_receipt",
          }),
        }),
      };
    }
    if (kind === "batch") {
      return {
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: "batch-internal" }]),
        }),
      };
    }
    if (kind === "receipt") {
      return {
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: CLOUD_ID }]),
        }),
      };
    }
    if (kind === "order") {
      return {
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: "order-cloud" }]),
        }),
      };
    }
    return { values: vi.fn().mockResolvedValue(undefined) };
  });
}

function chainUpdate() {
  mocks.mockUpdate.mockReturnValue({
    set: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue(undefined),
  });
}

function requestFor(events = [receiptEvent]) {
  return {
    deviceId: auth.deviceId,
    licenseKey: "KEY",
    batch: { batchId: BATCH_ID },
    events,
  };
}

describe("PosSync receipt identity acknowledgment", () => {
  const service = new PosSyncService();

  beforeEach(() => {
    mocks.mockSelect.mockReset();
    mocks.mockInsert.mockReset();
    mocks.mockUpdate.mockReset();
    mocks.mockExecute.mockReset();
    mocks.mockExecute.mockResolvedValue([]);
    mocks.cache.hit = false;
    mocks.cache.value = null;
    chainUpdate();
  });

  it("returns Cloud receipt identity on first receipt ingestion", async () => {
    queueSelects([[], [{ currency: "TND" }], [{ stationCode: "K20" }], [], []]);
    queueInserts(["batch", "receipt", "event"]);

    const result = await service.processBatch(requestFor(), auth);

    expect(result.failed, JSON.stringify(result.failed)).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.accepted).toEqual([EVENT_ID]);
    expect(result.receiptIdentities).toEqual([
      {
        eventId: EVENT_ID,
        localReceiptId: LOCAL_ID,
        cloudReceiptId: CLOUD_ID,
      },
    ]);
  });

  it("returns the same identity for an idempotent event replay", async () => {
    queueSelects([
      [],
      [{ currency: "TND" }],
      [{ stationCode: "K20" }],
      [{ id: "evt-row", status: "accepted" }],
      [
        {
          id: CLOUD_ID,
          netCents: 11765,
          taxCents: 2235,
          grossCents: 14000,
          currency: "TND",
          receiptNumber: "R20261128-K20-0003",
        },
      ],
    ]);
    queueInserts(["batch"]);

    const result = await service.processBatch(requestFor(), auth);

    expect(result.duplicate).toEqual([EVENT_ID]);
    expect(result.receiptIdentities).toEqual([
      {
        eventId: EVENT_ID,
        localReceiptId: LOCAL_ID,
        cloudReceiptId: CLOUD_ID,
      },
    ]);
  });

  it("recovers identity after a lost acknowledgment without resetting pull cursors", async () => {
    queueSelects([
      [
        {
          id: "batch-internal",
          posBatchId: BATCH_ID,
          acceptedCount: 1,
          duplicateCount: 0,
          failedCount: 0,
        },
      ],
      [{ id: CLOUD_ID }],
    ]);

    const result = await service.processBatch(requestFor(), auth);

    expect(result.status).toBe("duplicate_batch");
    expect(result.receiptIdentities).toEqual([
      {
        eventId: EVENT_ID,
        localReceiptId: LOCAL_ID,
        cloudReceiptId: CLOUD_ID,
      },
    ]);
  });

  it("returns the existing identity on concurrent unique-constraint ingestion", async () => {
    queueSelects([
      [],
      [
        {
          id: CLOUD_ID,
          netCents: 11765,
          taxCents: 2235,
          grossCents: 14000,
          currency: "TND",
          receiptNumber: "R20261128-K20-0003",
        },
      ],
      [{ id: CLOUD_ID }],
    ]);
    queueInserts(["conflict"]);

    const result = await (
      service as unknown as {
        upsertReceipt: (
          payload: typeof receiptEvent.payload,
          authCtx: typeof auth,
          batchId: string,
          currency: string,
          station: string,
        ) => Promise<{
          status: string;
          cloudReceiptId?: string;
          localReceiptId?: string;
        }>;
      }
    ).upsertReceipt(receiptEvent.payload, auth, "batch-race", "TND", "K20");

    expect(["accepted", "duplicate"]).toContain(result.status);
    expect(result.cloudReceiptId).toBe(CLOUD_ID);
    expect(result.localReceiptId).toBe(LOCAL_ID);
  });

  it("preserves original financials instead of overwriting on conflict", async () => {
    mocks.mockSelect.mockReturnValueOnce(
      chainSelect([
        {
          id: CLOUD_ID,
          netCents: 11765,
          taxCents: 2235,
          grossCents: 14000,
          currency: "TND",
          receiptNumber: "R20261128-K20-0003",
        },
      ]),
    );

    const result = await (
      service as unknown as {
        upsertReceipt: (
          payload: typeof receiptEvent.payload,
          authCtx: typeof auth,
          batchId: string,
          currency: string,
          station: string,
        ) => Promise<{ status: string; code?: string }>;
      }
    ).upsertReceipt(
      { ...receiptEvent.payload, grossCents: 15000 },
      auth,
      "batch-mut",
      "TND",
      "K20",
    );

    expect(result.status).toBe("failed");
    expect(result.code).toBe("financial_conflict");
    expect(mocks.mockUpdate).not.toHaveBeenCalled();
  });

  it("keeps accepted[] for older POS clients and only adds receiptIdentities", async () => {
    queueSelects([[], [{ currency: "TND" }], [], []]);
    queueInserts(["batch", "order", "event"]);

    const result = await service.processBatch(requestFor([orderEvent]), auth);

    expect(result.accepted).toEqual([orderEvent.eventId]);
    expect(result.receiptIdentities).toEqual([]);
    expect(result.ok).toBe(true);
    // The order insert stays serialized by the per-order advisory lock (c3df26b).
    const executedSql = mocks.mockExecute.mock.calls.map(([query]) => sqlText(query));
    expect(executedSql.some((text) => text.includes("pg_advisory_xact_lock"))).toBe(true);
  });

  it("rehydrates identity on a cached idempotency replay that omitted it", async () => {
    mocks.cache.hit = true;
    mocks.cache.value = {
      ok: true,
      batchId: "batch-internal",
      posBatchId: BATCH_ID,
      status: "completed",
      accepted: [EVENT_ID],
      duplicate: [],
      failed: [],
      counts: { accepted: 1, duplicate: 0, failed: 0 },
    };
    queueSelects([[{ id: CLOUD_ID }]]);

    const result = await service.processBatch(requestFor(), auth, "idem-1");

    expect(result.accepted).toEqual([EVENT_ID]);
    expect(result.receiptIdentities).toEqual([
      {
        eventId: EVENT_ID,
        localReceiptId: LOCAL_ID,
        cloudReceiptId: CLOUD_ID,
      },
    ]);
  });
});
