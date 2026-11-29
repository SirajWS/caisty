import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
}));

import { executeAdminAmountRefund, executePosLineRefund, getPosRefundable } from "../posRefundService.js";

const ORG = "11111111-1111-1111-1111-111111111111";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const DEVICE_B = "44444444-4444-4444-4444-444444444444";
const RECEIPT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY = "00000000-0000-4000-8000-000000000001";
const KEY2 = "00000000-0000-4000-8000-000000000002";

const receipt = {
  id: RECEIPT,
  orgId: ORG,
  customerId: null,
  deviceId: DEVICE,
  localReceiptId: "local-r1",
  localOrderId: "local-o1",
  receiptNumber: "R1",
  netCents: 810,
  taxCents: 190,
  grossCents: 1000,
  currency: "EUR",
  soldAt: new Date("2026-11-26T10:00:00.000Z"),
  status: "active",
};

const grant = {
  typ: "pos_refund_grant" as const,
  scope: "refund.execute" as const,
  customerId: "55555555-5555-4555-8555-555555555555",
  orgId: ORG,
  deviceId: DEVICE,
};

function chain(rows: unknown[]) {
  const c: Record<string, unknown> = {};
  const self = () => c;
  c.from = vi.fn(self);
  c.where = vi.fn(self);
  c.limit = vi.fn(self);
  c.for = vi.fn(async () => rows);
  c.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve, reject);
  return c;
}

function setupStore(options: {
  receipt?: typeof receipt | null;
  events?: unknown[];
  payments?: unknown[];
  orders?: unknown[];
  lines?: unknown[];
  existingEvent?: unknown;
} = {}) {
  const events = [...(options.events || [])];
  let n = 0;
  const next = () => {
    n += 1;
    if (n === 1) return chain(options.receipt === null ? [] : [options.receipt || receipt]);
    if (n === 2) return chain(options.existingEvent ? [options.existingEvent] : []);
    if (n === 3) return chain(options.payments || [{ id: "p1", method: "cash", amountCents: 1000, deviceId: DEVICE }]);
    if (n === 4) return chain(events);
    if (n === 5) return chain(options.orders || [{ id: ORDER }]);
    return chain(
      options.lines || [
        {
          lineIndex: 0,
          productName: "Coffee",
          sku: "C1",
          quantity: "2",
          unitPriceCents: 500,
          lineTotalCents: 1000,
          taxRateBps: 1900,
        },
      ],
    );
  };
  mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
    n = 0;
    const tx = {
      select: vi.fn(next),
      insert: vi.fn(() => ({
        values: vi.fn(async (value: unknown) => {
          events.push(value);
        }),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(async () => undefined),
        })),
      })),
    };
    return fn(tx);
  });
  let outer = 0;
  mocks.select.mockImplementation(() => {
    outer += 1;
    if (outer === 1) return chain(options.receipt === null ? [] : [options.receipt || receipt]);
    if (outer === 2) return chain(options.orders || [{ id: ORDER }]);
    return chain(
      options.lines || [
        {
          lineIndex: 0,
          productName: "Coffee",
          sku: "C1",
          quantity: "2",
          unitPriceCents: 500,
          lineTotalCents: 1000,
          taxRateBps: 1900,
        },
      ],
    );
  });
  return { events };
}

describe("posRefundService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.select.mockReset();
    mocks.transaction.mockReset();
  });

  it("returns refundable remaining amounts from original snapshots", async () => {
    setupStore();
    mocks.select.mockImplementation(() => chain([receipt]));
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        select: vi.fn(() => chain([])),
        insert: mocks.insert,
        update: mocks.update,
      }),
    );
    // getPosRefundable uses db.select repeatedly, not always tx
    let call = 0;
    mocks.select.mockImplementation(() => {
      call += 1;
      if (call === 1) return chain([receipt]);
      if (call === 2) return chain([]);
      if (call === 3) return chain([{ id: ORDER }]);
      if (call === 4)
        return chain([
          {
            lineIndex: 0,
            productName: "Coffee",
            sku: "C1",
            quantity: "2",
            unitPriceCents: 500,
            lineTotalCents: 1000,
            taxRateBps: 1900,
          },
        ]);
      return chain([{ id: "p1", method: "cash", amountCents: 1000, deviceId: DEVICE }]);
    });
    const result = await getPosRefundable({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.remainingAmountCents).toBe(1000);
    expect(result.data.itemBasedRefundSupported).toBe(true);
  });

  it("executes a partial POS refund and replays the same idempotency key", async () => {
    setupStore();
    const first = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.amountCents).toBe(500);

    setupStore({
      existingEvent: {
        receiptId: RECEIPT,
        eventType: "partial_refund",
        payload: {
          amountCents: 500,
          taxCents: 95,
          requestFingerprint:
            "pos_line|aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa|0:1.000|customer_request|cash",
          lines: [{ lineIndex: 0, qty: 1, amountCents: 500, taxCents: 95, netCents: 405 }],
        },
      },
    });
    const replay = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant,
    });
    expect(replay.ok).toBe(true);
    if (!replay.ok) return;
    expect(replay.replayed).toBe(true);
  });

  it("rejects the same idempotency key with a different payload", async () => {
    setupStore({
      existingEvent: {
        receiptId: RECEIPT,
        eventType: "partial_refund",
        payload: {
          requestFingerprint: "other",
          amountCents: 500,
        },
      },
    });
    const result = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("idempotency_conflict");
  });

  it("rejects mixed tenders", async () => {
    setupStore({
      payments: [
        { id: "p1", method: "cash", amountCents: 400, deviceId: DEVICE },
        { id: "p2", method: "card", amountCents: 600, deviceId: DEVICE },
      ],
    });
    const result = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY2,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("mixed_tender_unsupported");
  });

  it("rejects a receipt from another organization", async () => {
    setupStore({ receipt: null });
    mocks.select.mockImplementation(() => chain([]));
    const result = await executePosLineRefund({
      orgId: "99999999-9999-9999-9999-999999999999",
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY2,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant: { ...grant, orgId: "99999999-9999-9999-9999-999999999999" },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("receipt_not_found");
  });

  it("allows a same-organization device to refund another register's receipt", async () => {
    setupStore();
    const result = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE_B,
      receiptId: RECEIPT,
      idempotencyKey: KEY2,
      reasonCode: "wrong_item",
      refundPaymentMethod: "card",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant: { ...grant, deviceId: DEVICE_B },
    });
    expect(result.ok).toBe(true);
  });

  it("shares remaining-amount protection with admin amount-only refunds", async () => {
    const previousEvents = [
      {
        eventId: KEY,
        eventType: "partial_refund",
        payload: { amountCents: 1000, lines: [] },
      },
    ];
    mocks.select.mockImplementation(() => chain([{ id: RECEIPT, orgId: ORG }]));
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      let n = 0;
      const tx = {
        select: vi.fn(() => {
          n += 1;
          if (n === 1) return chain([receipt]);
          if (n === 2) return chain([]);
          return chain(previousEvents);
        }),
        insert: vi.fn(() => ({ values: vi.fn() })),
        update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
      };
      return fn(tx);
    });
    const admin = await executeAdminAmountRefund({
      receiptId: RECEIPT,
      amountCents: 100,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      idempotencyKey: KEY2,
      adminUserId: "admin-1",
    });
    expect(admin.ok).toBe(false);
    if (!admin.ok) expect(admin.code).toBe("receipt_fully_refunded");
  });
});
