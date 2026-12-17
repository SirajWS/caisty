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

import { executeAdminAmountRefund, executePosLineRefund, getPosRefundable, requiredRefundPermission } from "../posRefundService.js";

const MANAGER = { employeeId: "e-manager", permissions: ["refunds.partial", "refunds.full"] };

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
  originalLines?: unknown[];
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
    if (n === 5) return chain(options.originalLines || []);
    return chain(options.originalLines || []);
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
      if (call === 3) return chain([{ id: "p1", method: "cash", amountCents: 1000, deviceId: DEVICE }]);
      if (call === 4) return chain([]);
      if (call === 5) return chain([{ id: ORDER }]);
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
    expect(result.data.financialCalculationVersion).toBeNull();
    expect(result.data.originalLinesAuthoritative).toBe(false);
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
      employee: MANAGER,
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
      employee: MANAGER,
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
      employee: MANAGER,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("idempotency_conflict");
  });

  function refundAs(employee: { employeeId: string; permissions: string[] }, qty: number) {
    return executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY2,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty }],
      employee,
    });
  }

  it("REFUND.POLICY.1: exhausting the remaining balance needs refunds.full; leaving a balance needs refunds.partial", () => {
    expect(requiredRefundPermission({ amountCents: 1000, remainingTotalMinor: 1000 })).toBe("refunds.full");
    expect(requiredRefundPermission({ amountCents: 500, remainingTotalMinor: 1000 })).toBe("refunds.partial");
    // The rest after an earlier partial refund now needs refunds.full.
    expect(requiredRefundPermission({ amountCents: 500, remainingTotalMinor: 500 })).toBe("refunds.full");
    expect(requiredRefundPermission({ amountCents: 400, remainingTotalMinor: 500 })).toBe("refunds.partial");
    expect(requiredRefundPermission({ amountCents: 1, remainingTotalMinor: 1 })).toBe("refunds.full");
  });

  function refundWith(employee: { employeeId: string; permissions: string[] }, qty: number, key: string) {
    return executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: key,
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty }],
      employee,
    });
  }

  it("REFUND.POLICY.1: partial-only employee cannot fully refund through successive partial refunds", async () => {
    const { events } = setupStore();
    const partialOnly = { employeeId: "e-khalil", permissions: ["refunds.partial"] };
    const first = await refundWith(partialOnly, 1, KEY);
    expect(first.ok).toBe(true);
    expect(events).toHaveLength(1);
    expect((events[0] as { eventType: string }).eventType).toBe("partial_refund");
    expect((events[0] as { payload: Record<string, unknown> }).payload.refundPermission).toBe("refunds.partial");

    const second = await refundWith(partialOnly, 1, KEY2);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.code).toBe("PERMISSION_DENIED");
      expect(second.statusCode).toBe(403);
      expect(second.message).toMatch(/exhaust the remaining balance/);
    }
    // Rejected: no refund event, the first (historical) event is untouched.
    expect(events).toHaveLength(1);
    expect((events[0] as { payload: Record<string, unknown> }).payload.amountCents).toBe(500);
  });

  it("REFUND.POLICY.1: the remaining balance can be refunded with refunds.full (also with refunds.full only)", async () => {
    const { events } = setupStore();
    expect((await refundWith({ employeeId: "e-a", permissions: ["refunds.partial"] }, 1, KEY)).ok).toBe(true);
    const rest = await refundWith({ employeeId: "e-b", permissions: ["refunds.full"] }, 1, KEY2);
    expect(rest.ok).toBe(true);
    expect(events).toHaveLength(2);
    const last = events[1] as { eventType: string; payload: Record<string, unknown> };
    expect(last.eventType).toBe("refund");
    expect(last.payload.refundPermission).toBe("refunds.full");
    expect(last.payload.exhaustsRemaining).toBe(true);
    expect(last.payload.actorEmployeeId).toBe("e-b");
  });

  it("REFUND.POLICY.1: a manager with both permissions keeps refunding normally", async () => {
    const { events } = setupStore();
    expect((await refundWith(MANAGER, 1, KEY)).ok).toBe(true);
    expect((await refundWith(MANAGER, 1, KEY2)).ok).toBe(true);
    expect(events.map((e) => (e as { payload: Record<string, unknown> }).payload.refundPermission)).toEqual([
      "refunds.partial",
      "refunds.full",
    ]);
  });

  it("EMP.1e: an employee with only refunds.partial cannot refund the whole receipt", async () => {
    const { events } = setupStore();
    const result = await refundAs({ employeeId: "e1", permissions: ["refunds.partial"] }, 2);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PERMISSION_DENIED");
      expect(result.statusCode).toBe(403);
    }
    expect(events).toHaveLength(0);
  });

  it("EMP.1e: an employee with only refunds.full cannot refund part of a receipt", async () => {
    const { events } = setupStore();
    const result = await refundAs({ employeeId: "e1", permissions: ["refunds.full"] }, 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("PERMISSION_DENIED");
    expect(events).toHaveLength(0);
  });

  it("EMP.1e: records the refunding employee and the permission used", async () => {
    const { events } = setupStore();
    const result = await refundAs({ employeeId: "e-manager", permissions: ["refunds.full"] }, 2);
    expect(result.ok).toBe(true);
    const payload = (events[0] as { payload: Record<string, unknown> }).payload;
    expect(payload.actorEmployeeId).toBe("e-manager");
    expect(payload.refundPermission).toBe("refunds.full");
  });

  it("QA-064: the refund event is attributed to the employee, not a portal owner grant", async () => {
    const { events } = setupStore();
    const result = await refundAs({ employeeId: "e-manager", permissions: ["refunds.full"] }, 2);
    expect(result.ok).toBe(true);
    const event = events[0] as { actor: string; deviceId: string; payload: Record<string, unknown> };
    expect(event.actor).toBe("employee:e-manager");
    expect(event.deviceId).toBe(DEVICE);
    expect(event.payload.refundDeviceId).toBe(DEVICE);
    expect(event.payload.reasonCode).toBeTruthy();
    expect(event.payload.refundedAt).toBeTruthy();
  });

  it("EMP.1e: refuses without an employee", async () => {
    setupStore();
    const result = await refundAs({ employeeId: "", permissions: ["refunds.full"] }, 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("EMPLOYEE_SESSION_REQUIRED");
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
      employee: MANAGER,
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
      employee: MANAGER,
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
      employee: MANAGER,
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

  it("allocates version 2 refunds from authoritative original lines", async () => {
    const v2 = {
      ...receipt,
      financialCalculationVersion: 2,
      currency: "TND",
      grossCents: 14000,
      taxCents: 2235,
      netCents: 11765,
    };
    setupStore({
      receipt: v2,
      payments: [{ id: "p1", method: "card", amountCents: 14000, deviceId: DEVICE }],
      originalLines: [
        {
          id: "ol1",
          originalLineId: "line-a",
          lineIndex: 0,
          sku: "C1",
          productName: "Coffee",
          quantity: "2",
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
    });
    mocks.select.mockImplementation(() => chain([v2]));
    const result = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEVICE,
      receiptId: RECEIPT,
      idempotencyKey: KEY2,
      reasonCode: "customer_request",
      refundPaymentMethod: "card",
      lines: [{ lineIndex: 0, qty: 1 }],
      employee: MANAGER,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.amountCents).toBe(7000);
    expect(result.data.taxCents).toBe(1118);
    expect(result.data.netCents).toBe(5882);
    expect(result.data.financialCalculationVersion).toBe(2);
  });

  it("rejects admin amount-only refunds on version 2 receipts", async () => {
    const v2 = { ...receipt, financialCalculationVersion: 2 };
    mocks.select.mockImplementation(() => chain([{ id: RECEIPT, orgId: ORG }]));
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => {
      let n = 0;
      const tx = {
        select: vi.fn(() => {
          n += 1;
          if (n === 1) return chain([v2]);
          return chain([]);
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
    if (!admin.ok) expect(admin.code).toBe("version2_amount_only_unsupported");
  });
});
