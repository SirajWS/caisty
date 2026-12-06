import { describe, expect, it } from "vitest";

import { composeReceiptSnapshot, MAX_RECEIPT_CORRECTION_EVENTS } from "../receiptSnapshot.js";

const RECEIPT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LINE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const EVENT_A = "11111111-1111-4111-8111-111111111111";
const EVENT_B = "22222222-2222-4222-8222-222222222222";

function receipt(overrides: Record<string, unknown> = {}) {
  return {
    id: RECEIPT_ID,
    orgId: "11111111-1111-1111-1111-111111111111",
    deviceId: DEVICE,
    localReceiptId: "local-r1",
    localOrderId: "local-o1",
    receiptNumber: "R1",
    netCents: 840,
    taxCents: 160,
    grossCents: 1000,
    currency: "EUR",
    fiscalStatus: "pending",
    status: "active",
    soldAt: new Date("2026-11-28T10:00:00.000Z"),
    createdAt: new Date("2026-11-28T10:00:00.000Z"),
    updatedAt: new Date("2026-11-28T10:00:00.000Z"),
    ...overrides,
  };
}

function line(overrides: Record<string, unknown> = {}) {
  return {
    id: LINE_ID,
    orderId: "order-cloud",
    lineIndex: 0,
    productName: "Burger",
    sku: "BRG",
    quantity: "2",
    unitPriceCents: 500,
    lineTotalCents: 1000,
    taxRateBps: 1900,
    ...overrides,
  };
}

function payment(method: string, overrides: Record<string, unknown> = {}) {
  return {
    deviceId: DEVICE,
    localReceiptId: "local-r1",
    localOrderId: "local-o1",
    localPaymentId: "pay-1",
    method,
    amountCents: 1000,
    currency: "EUR",
    paidAt: new Date("2026-11-28T10:01:00.000Z"),
    ...overrides,
  };
}

describe("composeReceiptSnapshot", () => {
  it("EMP.SALES.1: carries only the Cloud-verified seller of the created event", () => {
    const base = { receipt: receipt(), payments: [payment("cash")], orderLines: [line()], localPaymentId: "pay-1" };
    const created = {
      eventId: EVENT_A,
      receiptId: RECEIPT_ID,
      eventType: "created",
      occurredAt: new Date("2026-11-28T10:00:00.000Z"),
      payload: { attribution: { source: "employee_session_proof" } },
      actor: "abir",
    };
    const refund = {
      eventId: EVENT_B,
      receiptId: RECEIPT_ID,
      eventType: "partial_refund",
      occurredAt: new Date("2026-11-28T11:00:00.000Z"),
      payload: { amountCents: 100 },
      actor: "Siraj",
    };
    expect(composeReceiptSnapshot({ ...base, events: [created, refund] }).employeeLabel).toBe("abir");
    // Legacy receipt: no created event → not recorded; a refund actor is never the seller.
    expect(composeReceiptSnapshot({ ...base, events: [refund] }).employeeLabel).toBeNull();
    expect(composeReceiptSnapshot({ ...base, events: [] }).employeeLabel).toBeNull();
    // The seller adds no financial change.
    const a = composeReceiptSnapshot({ ...base, events: [created] });
    const b = composeReceiptSnapshot({ ...base, events: [] });
    expect({ ...a, employeeLabel: null }).toEqual(b);
  });

  it("preserves a CARD original payment and EUR precision", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("card")],
      orderLines: [line()],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.id).toBe(RECEIPT_ID);
    expect(snapshot.originalPaymentMethod).toBe("card");
    expect(snapshot.originalPaymentPresent).toBe(true);
    expect(snapshot.currencyPrecision).toBe(2);
    expect(snapshot.originalLinesComplete).toBe(true);
    expect(snapshot.originalLines?.[0]?.originalLineId).toBe(LINE_ID);
    expect(snapshot.originalLines?.[0]?.productName).toBe("Burger");
    expect(snapshot.originalLines?.[0]?.unitPriceCents).toBe(500);
    expect(snapshot.originalLines?.[0]?.originalQty).toBe(2);
    expect(snapshot.legacyIncomplete).toBe(false);
    expect(snapshot.quantityRefundsSupported).toBe(true);
  });

  it("preserves a CASH original payment", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("cash")],
      orderLines: [line()],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.originalPaymentMethod).toBe("cash");
  });

  it("does not classify missing payment as CASH", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [],
      orderLines: [line()],
      events: [],
      localPaymentId: null,
    });
    expect(snapshot.originalPaymentPresent).toBe(false);
    expect(snapshot.originalPaymentMethod).toBeNull();
    expect(snapshot.legacyIncomplete).toBe(true);
  });

  it("does not classify unknown payment as CASH", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("unknown")],
      orderLines: [line()],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.originalPaymentMethod).toBe("other");
    expect(snapshot.originalPayments?.[0]?.method).toBe("unknown");
  });

  it("uses TND currency precision 3", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({ currency: "TND", netCents: 11765, taxCents: 2235, grossCents: 14000 }),
      payments: [payment("card", { currency: "TND", amountCents: 14000 })],
      orderLines: [line({ unitPriceCents: 7000, lineTotalCents: 14000 })],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.currencyPrecision).toBe(3);
    expect(snapshot.grossCents).toBe(14000);
    expect(snapshot.financialCalculationVersion).toBeNull();
  });

  it("exposes explicit version 2 without replacing stored inclusive amounts", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({
        currency: "TND",
        netCents: 11765,
        taxCents: 2235,
        grossCents: 14000,
        financialCalculationVersion: 2,
      }),
      payments: [payment("card", { currency: "TND", amountCents: 14000 })],
      orderLines: [line({ unitPriceCents: 7000, lineTotalCents: 14000 })],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.financialCalculationVersion).toBe(2);
    expect(snapshot.taxCents).toBe(2235);
    expect(snapshot.netCents).toBe(11765);
    expect(snapshot.grossCents).toBe(14000);
    expect(snapshot.originalLineFinancialSource).toBe("legacy_reconstructed");
    expect(snapshot.originalLinesAuthoritative).toBe(false);
  });

  it("exposes stored original line financials as authoritative and not reconstructed", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({
        currency: "TND",
        netCents: 11765,
        taxCents: 2235,
        grossCents: 14000,
        financialCalculationVersion: 2,
      }),
      payments: [payment("card", { currency: "TND", amountCents: 14000 })],
      orderLines: [line({ unitPriceCents: 9999, lineTotalCents: 9999, taxRateBps: 700 })],
      events: [],
      localPaymentId: "pay-1",
      storedOriginalLines: [
        {
          id: LINE_ID,
          receiptId: RECEIPT_ID,
          lineIndex: 0,
          originalLineId: "line-a",
          sku: "BRG",
          productName: "Burger",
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
    expect(snapshot.originalLinesAuthoritative).toBe(true);
    expect(snapshot.originalLineFinancialSource).toBe("authoritative");
    expect(snapshot.originalLines?.[0]?.originalLineTaxCents).toBe(2235);
    expect(snapshot.originalLines?.[0]?.originalLineNetCents).toBe(11765);
    expect(snapshot.originalLines?.[0]?.preDiscountGrossCents).toBe(14000);
    expect(snapshot.originalLines?.[0]?.unitPriceCents).toBe(7000);
    expect(snapshot.remainingAmountCents).toBe(14000);
    expect(snapshot.remainingTaxCents).toBe(2235);
  });

  it("keeps leftover stored VAT after a version 2 partial refund", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({
        currency: "TND",
        netCents: 11765,
        taxCents: 2235,
        grossCents: 14000,
        financialCalculationVersion: 2,
        status: "partial_refund",
      }),
      payments: [payment("card", { currency: "TND", amountCents: 14000 })],
      orderLines: [line({ unitPriceCents: 7000, lineTotalCents: 14000 })],
      events: [
        {
          eventId: EVENT_A,
          receiptId: RECEIPT_ID,
          eventType: "partial_refund",
          occurredAt: new Date("2026-11-28T11:00:00.000Z"),
          payload: {
            amountCents: 7000,
            taxCents: 1118,
            netCents: 5882,
            lines: [
              {
                lineIndex: 0,
                originalLineId: "line-a",
                qty: 1,
                amountCents: 7000,
                taxCents: 1118,
                netCents: 5882,
              },
            ],
          },
        },
      ],
      localPaymentId: "pay-1",
      storedOriginalLines: [
        {
          id: LINE_ID,
          receiptId: RECEIPT_ID,
          lineIndex: 0,
          originalLineId: "line-a",
          sku: "BRG",
          productName: "Burger",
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
    expect(snapshot.remainingAmountCents).toBe(7000);
    expect(snapshot.remainingTaxCents).toBe(1117);
    expect(snapshot.remainingNetCents).toBe(5883);
    expect(snapshot.originalLines?.[0]?.remainingLineTaxCents).toBe(1117);
    expect(snapshot.originalLines?.[0]?.remainingQty).toBe(1);
  });

  it("exposes explicit version 1 next to stored additive amounts", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({
        currency: "TND",
        netCents: 11340,
        taxCents: 2660,
        grossCents: 14000,
        financialCalculationVersion: 1,
      }),
      payments: [payment("card", { currency: "TND", amountCents: 14000 })],
      orderLines: [line({ unitPriceCents: 7000, lineTotalCents: 14000 })],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.financialCalculationVersion).toBe(1);
    expect(snapshot.taxCents).toBe(2660);
  });

  it("marks missing original lines as incomplete and blocks quantity refunds", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("card")],
      orderLines: [],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.originalLinesComplete).toBe(false);
    expect(snapshot.originalLines).toEqual([]);
    expect(snapshot.quantityRefundsSupported).toBe(false);
    expect(snapshot.legacyIncomplete).toBe(true);
  });

  it("keeps historical unit price and stored tax, not live catalog values", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({ taxCents: 160, grossCents: 1000, netCents: 840 }),
      payments: [payment("card")],
      orderLines: [line({ unitPriceCents: 500, taxRateBps: 1900 })],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot.originalLines?.[0]?.unitPriceCents).toBe(500);
    expect(snapshot.taxCents).toBe(160);
    expect(snapshot.originalLines?.[0]?.originalLineTaxCents).toBe(160);
  });

  it("summarizes a partial refund", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("card")],
      orderLines: [line()],
      events: [
        {
          eventId: EVENT_A,
          receiptId: RECEIPT_ID,
          eventType: "partial_refund",
          occurredAt: new Date("2026-11-28T11:00:00.000Z"),
          payload: {
            amountCents: 500,
            taxCents: 80,
            lines: [{ lineIndex: 0, qty: 1 }],
          },
        },
      ],
      localPaymentId: "pay-1",
    });
    expect(snapshot.refundedAmountCents).toBe(500);
    expect(snapshot.remainingAmountCents).toBe(500);
    expect(snapshot.refundEventCount).toBe(1);
    expect(snapshot.originalLines?.[0]?.remainingQty).toBe(1);
    expect(snapshot.originalLines?.[0]?.refundedQty).toBe(1);
  });

  it("summarizes a full refund", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({ status: "refunded" }),
      payments: [payment("card")],
      orderLines: [line()],
      events: [
        {
          eventId: EVENT_A,
          receiptId: RECEIPT_ID,
          eventType: "refund",
          occurredAt: new Date("2026-11-28T11:00:00.000Z"),
          payload: {
            amountCents: 1000,
            taxCents: 160,
            lines: [{ lineIndex: 0, qty: 2 }],
          },
        },
      ],
      localPaymentId: "pay-1",
    });
    expect(snapshot.refundedAmountCents).toBe(1000);
    expect(snapshot.remainingAmountCents).toBe(0);
    expect(snapshot.originalLines?.[0]?.remainingQty).toBe(0);
  });

  it("sums multiple partial refunds and ignores duplicate event ids", () => {
    const event = {
      eventId: EVENT_A,
      receiptId: RECEIPT_ID,
      eventType: "partial_refund",
      occurredAt: new Date("2026-11-28T11:00:00.000Z"),
      payload: { amountCents: 250, lines: [{ lineIndex: 0, qty: 0.5 }] },
    };
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("card")],
      orderLines: [line()],
      events: [
        event,
        event,
        {
          eventId: EVENT_B,
          receiptId: RECEIPT_ID,
          eventType: "partial_refund",
          occurredAt: new Date("2026-11-28T12:00:00.000Z"),
          payload: { amountCents: 250, lines: [{ lineIndex: 0, qty: 0.5 }] },
        },
      ],
      localPaymentId: "pay-1",
    });
    expect(snapshot.refundedAmountCents).toBe(500);
    expect(snapshot.refundEventCount).toBe(2);
    expect(snapshot.correctionEvents).toHaveLength(2);
  });

  it("bounds correction event arrays", () => {
    const events = Array.from({ length: MAX_RECEIPT_CORRECTION_EVENTS + 5 }, (_, i) => ({
      eventId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      receiptId: RECEIPT_ID,
      eventType: "partial_refund",
      occurredAt: new Date(Date.UTC(2026, 10, 28, 10, i)),
      payload: { amountCents: 1 },
    }));
    const snapshot = composeReceiptSnapshot({
      receipt: receipt({ grossCents: 1000 }),
      payments: [payment("card")],
      orderLines: [line()],
      events,
      localPaymentId: "pay-1",
    });
    expect(snapshot.correctionEvents).toHaveLength(MAX_RECEIPT_CORRECTION_EVENTS);
    expect(snapshot.correctionEventsTruncated).toBe(true);
    expect(snapshot.refundEventCount).toBe(MAX_RECEIPT_CORRECTION_EVENTS + 5);
  });

  it("keeps original identity fields for older POS clients", () => {
    const snapshot = composeReceiptSnapshot({
      receipt: receipt(),
      payments: [payment("card")],
      orderLines: [line()],
      events: [],
      localPaymentId: "pay-1",
    });
    expect(snapshot).toMatchObject({
      id: RECEIPT_ID,
      localReceiptId: "local-r1",
      sourceDeviceId: DEVICE,
      receiptNumber: "R1",
      netCents: 840,
      taxCents: 160,
      grossCents: 1000,
      currency: "EUR",
    });
  });
});
