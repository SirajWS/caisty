import { describe, expect, it } from "vitest";

import {
  aggregateFinancialReporting,
  classifyPaymentMethod,
  groupProductsByDisplayName,
  instantInReportingPeriod,
  isConfirmedMonetaryRefund,
  mapPosRecordsToReportingInput,
  quantityToMilli,
  type FinancialReportingRefund,
  type FinancialReportingSale,
} from "../financialReporting.js";

const TZ = "Europe/Berlin";

function sale(partial: Partial<FinancialReportingSale> & Pick<FinancialReportingSale, "receiptId" | "soldAt" | "grossMinor">): FinancialReportingSale {
  return {
    currency: "TND",
    paid: true,
    status: "active",
    netMinor: partial.netMinor ?? 0,
    vatMinor: partial.vatMinor ?? 0,
    payments: partial.payments,
    lines: partial.lines,
    ...partial,
  };
}

function refund(
  partial: Partial<FinancialReportingRefund> &
    Pick<FinancialReportingRefund, "eventId" | "receiptId" | "occurredAt">,
): FinancialReportingRefund {
  return {
    eventType: "refund",
    financialStatus: "confirmed",
    currency: "TND",
    ...partial,
  };
}

const NOV29 = { fromInclusive: "2026-11-29", toInclusive: "2026-11-29" };
const NOV30 = { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" };
const NOV29_30 = { fromInclusive: "2026-11-29", toInclusive: "2026-11-30" };

function merchantReferenceInput() {
  const receipts = [
    {
      id: "r-29-k18-1",
      orgId: "org-m",
      deviceId: "d18",
      localReceiptId: "l-29-k18-1",
      localOrderId: "o-29-k18-1",
      soldAt: "2026-11-29T01:18:21.892Z",
      grossCents: 14000,
      netCents: 11340,
      taxCents: 2660,
      currency: "TND",
      status: "partial_refund",
      financialCalculationVersion: null as number | null,
    },
    {
      id: "r-29-k17-1",
      orgId: "org-m",
      deviceId: "d17",
      localReceiptId: "l-29-k17-1",
      localOrderId: "o-29-k17-1",
      soldAt: "2026-11-29T01:19:03.249Z",
      grossCents: 14000,
      netCents: 11340,
      taxCents: 2660,
      currency: "TND",
      status: "refunded",
      financialCalculationVersion: null,
    },
    {
      id: "r-29-k18-2",
      orgId: "org-m",
      deviceId: "d18",
      localReceiptId: "l-29-k18-2",
      localOrderId: "o-29-k18-2",
      soldAt: "2026-11-29T06:13:34.598Z",
      grossCents: 14000,
      netCents: 11765,
      taxCents: 2235,
      currency: "TND",
      status: "active",
      financialCalculationVersion: 2,
    },
    {
      id: "r-29-k17-2",
      orgId: "org-m",
      deviceId: "d17",
      localReceiptId: "l-29-k17-2",
      localOrderId: "o-29-k17-2",
      soldAt: "2026-11-29T06:14:46.529Z",
      grossCents: 14000,
      netCents: 11765,
      taxCents: 2235,
      currency: "TND",
      status: "refunded",
      financialCalculationVersion: 2,
    },
    {
      id: "r-29-k18-3",
      orgId: "org-m",
      deviceId: "d18",
      localReceiptId: "l-29-k18-3",
      localOrderId: "o-29-k18-3",
      soldAt: "2026-11-29T06:45:03.075Z",
      grossCents: 12600,
      netCents: 10588,
      taxCents: 2012,
      currency: "TND",
      status: "active",
      financialCalculationVersion: 2,
    },
    {
      id: "r-29-k18-4",
      orgId: "org-m",
      deviceId: "d18",
      localReceiptId: "l-29-k18-4",
      localOrderId: "o-29-k18-4",
      soldAt: "2026-11-29T06:46:10.000Z",
      grossCents: 10000,
      netCents: 8882,
      taxCents: 1118,
      currency: "TND",
      status: "active",
      financialCalculationVersion: 2,
    },
    {
      id: "r-30-k17-1",
      orgId: "org-m",
      deviceId: "d17",
      localReceiptId: "l-30-k17-1",
      localOrderId: "o-30-k17-1",
      soldAt: "2026-11-30T00:14:46.677Z",
      grossCents: 14000,
      netCents: 11765,
      taxCents: 2235,
      currency: "TND",
      status: "refunded",
      financialCalculationVersion: 2,
    },
    {
      id: "r-30-k18-1",
      orgId: "org-m",
      deviceId: "d18",
      localReceiptId: "l-30-k18-1",
      localOrderId: "o-30-k18-1",
      soldAt: "2026-11-30T00:14:55.771Z",
      grossCents: 14000,
      netCents: 11765,
      taxCents: 2235,
      currency: "TND",
      status: "partial_refund",
      financialCalculationVersion: 2,
    },
  ];

  const payments = receipts.map((receipt) => ({
    orgId: receipt.orgId,
    deviceId: receipt.deviceId,
    localReceiptId: receipt.localReceiptId,
    method: [
      "r-29-k18-2",
      "r-29-k18-3",
      "r-29-k18-4",
      "r-30-k17-1",
    ].includes(receipt.id)
      ? "cash"
      : "card",
    amountCents: receipt.grossCents,
    currency: "TND",
  }));

  const originalLines = [
    { receiptId: "r-29-k18-2", sku: "p_n7anuw9", originalLineId: "ol-a", lineIndex: 0, productName: "BURGER", quantity: 2, finalGrossCents: 14000, netCents: 11765, taxCents: 2235 },
    { receiptId: "r-29-k17-2", sku: "p_qmq3bcp", originalLineId: "453b9ef5-0a7c-4039-81db-41197ab7b717", lineIndex: 0, productName: "BURGER", quantity: 2, finalGrossCents: 14000, netCents: 11765, taxCents: 2235 },
    { receiptId: "r-29-k18-3", sku: "p_n7anuw9", originalLineId: "ol-c", lineIndex: 0, productName: "BURGER", quantity: 2, finalGrossCents: 12600, netCents: 10588, taxCents: 2012 },
    { receiptId: "r-29-k18-4", sku: "p_n7anuw9", originalLineId: "ol-d", lineIndex: 0, productName: "BURGER", quantity: 1, finalGrossCents: 7000, netCents: 5882, taxCents: 1118 },
    { receiptId: "r-29-k18-4", sku: "p_sd5swp4", originalLineId: "ol-e", lineIndex: 1, productName: "TAX TEST 0%", quantity: 1, finalGrossCents: 3000, netCents: 3000, taxCents: 0 },
    { receiptId: "r-30-k17-1", sku: "p_qmq3bcp", originalLineId: "e0dfe909-8341-4262-b26e-697fc7b76949", lineIndex: 0, productName: "BURGER", quantity: 2, finalGrossCents: 14000, netCents: 11765, taxCents: 2235 },
    { receiptId: "r-30-k18-1", sku: "p_n7anuw9", originalLineId: "77d523eb-f0b5-4f44-b3b7-4bed18f58ac8", lineIndex: 0, productName: "BURGER", quantity: 2, finalGrossCents: 14000, netCents: 11765, taxCents: 2235 },
  ];

  const orderLines = [
    { orgId: "org-m", deviceId: "d18", localOrderId: "o-29-k18-1", sku: "p_n7anuw9", productName: "BURGER", lineIndex: 0, quantity: 2, lineTotalCents: 14000 },
    { orgId: "org-m", deviceId: "d17", localOrderId: "o-29-k17-1", sku: "p_qmq3bcp", productName: "BURGER", lineIndex: 0, quantity: 2, lineTotalCents: 14000 },
  ];

  const events = [
    {
      eventId: "0384eba3-3aaf-441a-bed8-072256f7db6d",
      orgId: "org-m",
      receiptId: "r-29-k18-1",
      eventType: "partial_refund",
      occurredAt: "2026-11-29T01:22:25.342Z",
      payload: { financialStatus: "confirmed", amountCents: 7000, taxCents: 1330, netCents: 5670, refundPaymentMethod: "card", currency: "TND", lines: [{ qty: 1, netCents: 5670, taxCents: 1330, lineIndex: 0, amountCents: 7000, productName: "BURGER" }] },
    },
    {
      eventId: "47e5787e-36d7-4e6b-835c-a828a6190cb7",
      orgId: "org-m",
      receiptId: "r-29-k17-1",
      eventType: "refund",
      occurredAt: "2026-11-29T01:27:24.428Z",
      payload: { financialStatus: "confirmed", amountCents: 14000, taxCents: 2660, netCents: 11340, refundPaymentMethod: "card", currency: "TND", lines: [{ qty: 2, netCents: 11340, taxCents: 2660, lineIndex: 0, amountCents: 14000, productName: "BURGER" }] },
    },
    {
      eventId: "e5854ff7-439a-4284-883f-675cc70ed620",
      orgId: "org-m",
      receiptId: "r-29-k17-2",
      eventType: "partial_refund",
      occurredAt: "2026-11-29T07:07:09.250Z",
      payload: { financialStatus: "confirmed", amountCents: 7000, taxCents: 1118, netCents: 5882, refundPaymentMethod: "card", currency: "TND", lines: [{ qty: 1, netCents: 5882, taxCents: 1118, lineIndex: 0, taxRateBps: 1900, amountCents: 7000, productName: "BURGER", originalLineId: "453b9ef5-0a7c-4039-81db-41197ab7b717" }] },
    },
    {
      eventId: "73fc82bd-e5de-4dc8-b2e8-7b97a1eb88b1",
      orgId: "org-m",
      receiptId: "r-29-k17-2",
      eventType: "refund",
      occurredAt: "2026-11-29T07:11:07.649Z",
      payload: { financialStatus: "confirmed", amountCents: 7000, taxCents: 1117, netCents: 5883, refundPaymentMethod: "card", currency: "TND", lines: [{ qty: 1, netCents: 5883, taxCents: 1117, lineIndex: 0, taxRateBps: 1900, amountCents: 7000, productName: "BURGER", originalLineId: "453b9ef5-0a7c-4039-81db-41197ab7b717" }] },
    },
    {
      eventId: "e315925e-e4f1-432b-a3a9-e80bd87ae6bc",
      orgId: "org-m",
      receiptId: "r-30-k17-1",
      eventType: "refund",
      occurredAt: "2026-11-30T00:17:56.129Z",
      payload: { financialStatus: "confirmed", amountCents: 14000, taxCents: 2235, netCents: 11765, refundPaymentMethod: "cash", currency: "TND", lines: [{ qty: 2, netCents: 11765, taxCents: 2235, lineIndex: 0, amountCents: 14000, productName: "BURGER", originalLineId: "e0dfe909-8341-4262-b26e-697fc7b76949" }] },
    },
    {
      eventId: "78c366ea-efd4-4266-acd5-30425ff6fa83",
      orgId: "org-m",
      receiptId: "r-30-k18-1",
      eventType: "partial_refund",
      occurredAt: "2026-11-30T00:19:18.591Z",
      payload: { financialStatus: "confirmed", amountCents: 7000, taxCents: 1118, netCents: 5882, refundPaymentMethod: "card", currency: "TND", lines: [{ qty: 1, netCents: 5882, taxCents: 1118, lineIndex: 0, amountCents: 7000, productName: "BURGER", originalLineId: "77d523eb-f0b5-4f44-b3b7-4bed18f58ac8" }] },
    },
  ];

  return mapPosRecordsToReportingInput({
    receipts,
    payments,
    originalLines,
    orderLines,
    events,
  });
}

describe("financial reporting eligibility", () => {
  it("includes confirmed refunds and excludes pending/failed/rejected", () => {
    expect(isConfirmedMonetaryRefund({ eventType: "refund", financialStatus: "confirmed" })).toBe(true);
    expect(isConfirmedMonetaryRefund({ eventType: "partial_refund" })).toBe(true);
    expect(isConfirmedMonetaryRefund({ eventType: "refund", financialStatus: "pending" })).toBe(false);
    expect(isConfirmedMonetaryRefund({ eventType: "refund", financialStatus: "failed" })).toBe(false);
    expect(isConfirmedMonetaryRefund({ eventType: "refund", financialStatus: "rejected" })).toBe(false);
    expect(isConfirmedMonetaryRefund({ eventType: "printed", financialStatus: "confirmed" })).toBe(false);
  });

  it("does not guess CASH for unknown payment methods", () => {
    expect(classifyPaymentMethod(null)).toBe("unallocated");
    expect(classifyPaymentMethod("")).toBe("unallocated");
    expect(classifyPaymentMethod("unknown")).toBe("unallocated");
    expect(classifyPaymentMethod("cash")).toBe("cash");
    expect(classifyPaymentMethod("card")).toBe("card");
  });
});

describe("financial reporting periods", () => {
  it("keeps sales on the sale calendar day and refunds on the event calendar day", () => {
    const sales = [
      sale({
        receiptId: "s1",
        soldAt: "2026-11-29T10:00:00.000Z",
        grossMinor: 1000,
        netMinor: 840,
        vatMinor: 160,
        payments: [{ method: "cash", amountMinor: 1000, currency: "TND" }],
      }),
    ];
    const refunds = [
      refund({
        eventId: "e1",
        receiptId: "s1",
        occurredAt: "2026-11-30T10:00:00.000Z",
        grossMinor: 1000,
        netMinor: 840,
        vatMinor: 160,
        refundPaymentMethod: "cash",
      }),
    ];
    const saleDay = aggregateFinancialReporting({
      sales,
      refunds,
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    const refundDay = aggregateFinancialReporting({
      sales,
      refunds,
      period: NOV30,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(saleDay.original.grossMinor).toBe(1000);
    expect(saleDay.refunded.grossMinor).toBe(0);
    expect(refundDay.original.grossMinor).toBe(0);
    expect(refundDay.refunded.grossMinor).toBe(1000);
    expect(refundDay.adjusted.grossMinor).toBe(-1000);
  });

  it("treats midnight Berlin instants as the next calendar day", () => {
    expect(
      instantInReportingPeriod("2026-11-29T23:00:00.000Z", {
        fromInclusive: "2026-11-30",
        toInclusive: "2026-11-30",
        timeZone: TZ,
      }),
    ).toBe(true);
  });

  it("uses exclusive next-day bounds across months and years", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({ receiptId: "dec", soldAt: "2026-12-01T00:00:00.000Z", grossMinor: 5, currency: "TND" }),
        sale({ receiptId: "jan", soldAt: "2027-01-01T00:00:00.000Z", grossMinor: 9, currency: "TND" }),
      ],
      refunds: [],
      period: { fromInclusive: "2026-11-01", toInclusive: "2026-11-30" },
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.grossMinor).toBe(0);
  });

  it("handles Europe/Berlin DST spring-forward and fall-back dates", () => {
    const spring = instantInReportingPeriod("2026-03-29T00:30:00.000Z", {
      fromInclusive: "2026-03-29",
      toInclusive: "2026-03-29",
      timeZone: TZ,
    });
    const fall = instantInReportingPeriod("2026-10-25T00:30:00.000Z", {
      fromInclusive: "2026-10-25",
      toInclusive: "2026-10-25",
      timeZone: TZ,
    });
    expect(spring).toBe(true);
    expect(fall).toBe(true);
  });
});

describe("financial reporting contract", () => {
  it("keeps original sale amounts when a receipt is fully refunded", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "full",
          soldAt: "2026-11-30T00:14:46.677Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          status: "refunded",
          financialCalculationVersion: 2,
          payments: [{ method: "cash", amountMinor: 14000, currency: "TND" }],
        }),
      ],
      refunds: [
        refund({
          eventId: "e-full",
          receiptId: "full",
          occurredAt: "2026-11-30T00:17:56.129Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          refundPaymentMethod: "cash",
        }),
      ],
      period: NOV30,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.grossMinor).toBe(14000);
    expect(result.refunded.grossMinor).toBe(14000);
    expect(result.adjusted.grossMinor).toBe(0);
    expect(result.counts.fullyRefundedReceiptCount).toBe(1);
  });

  it("keeps a partial refund in original sales and subtracts only the confirmed event", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "partial",
          soldAt: "2026-11-30T00:14:55.771Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          status: "partial_refund",
          payments: [{ method: "card", amountMinor: 14000, currency: "TND" }],
        }),
      ],
      refunds: [
        refund({
          eventId: "e-partial",
          receiptId: "partial",
          eventType: "partial_refund",
          occurredAt: "2026-11-30T00:19:18.591Z",
          grossMinor: 7000,
          netMinor: 5882,
          vatMinor: 1118,
          refundPaymentMethod: "card",
        }),
      ],
      period: NOV30,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.grossMinor).toBe(14000);
    expect(result.refunded.grossMinor).toBe(7000);
    expect(result.adjusted.grossMinor).toBe(7000);
    expect(result.counts.partiallyRefundedReceiptCount).toBe(1);
  });

  it("applies two sequential partial refunds without VAT drift", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "seq",
          soldAt: "2026-11-29T06:14:46.529Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          financialCalculationVersion: 2,
          payments: [{ method: "card", amountMinor: 14000, currency: "TND" }],
        }),
      ],
      refunds: [
        refund({
          eventId: "v2a",
          receiptId: "seq",
          eventType: "partial_refund",
          occurredAt: "2026-11-29T07:07:09.250Z",
          grossMinor: 7000,
          netMinor: 5882,
          vatMinor: 1118,
          refundPaymentMethod: "card",
        }),
        refund({
          eventId: "v2b",
          receiptId: "seq",
          eventType: "refund",
          occurredAt: "2026-11-29T07:11:07.649Z",
          grossMinor: 7000,
          netMinor: 5883,
          vatMinor: 1117,
          refundPaymentMethod: "card",
        }),
      ],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.refunded.vatMinor).toBe(2235);
    expect(result.adjusted.vatMinor).toBe(0);
    expect(result.refunded.confirmedEventCount).toBe(2);
  });

  it("deduplicates refund events by event identity", () => {
    const duplicate = refund({
      eventId: "same",
      receiptId: "s1",
      occurredAt: "2026-11-29T10:00:00.000Z",
      grossMinor: 7000,
      netMinor: 5882,
      vatMinor: 1118,
    });
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "s1",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 7000,
          netMinor: 5882,
          vatMinor: 1118,
        }),
      ],
      refunds: [duplicate, { ...duplicate }],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.refunded.grossMinor).toBe(7000);
    expect(result.refunded.confirmedEventCount).toBe(1);
  });

  it("excludes pending and failed refunds from monetary totals", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "s1",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 7000,
          netMinor: 5882,
          vatMinor: 1118,
        }),
      ],
      refunds: [
        refund({
          eventId: "pending",
          receiptId: "s1",
          occurredAt: "2026-11-29T10:00:00.000Z",
          financialStatus: "pending",
          grossMinor: 7000,
        }),
        refund({
          eventId: "failed",
          receiptId: "s1",
          occurredAt: "2026-11-29T11:00:00.000Z",
          financialStatus: "failed",
          grossMinor: 7000,
        }),
      ],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.refunded.grossMinor).toBe(0);
    expect(result.original.grossMinor).toBe(7000);
  });

  it("does not deduct unpaid cancellations from paid revenue", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "paid",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 3000,
          netMinor: 3000,
          vatMinor: 0,
        }),
      ],
      refunds: [],
      unpaidCancellations: [{ canceledAt: "2026-11-29T12:00:00.000Z", paid: false }],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.grossMinor).toBe(3000);
    expect(result.adjusted.grossMinor).toBe(3000);
    expect(result.counts.unpaidCancellationCount).toBe(1);
  });

  it("returns zeros for an empty period", () => {
    const result = aggregateFinancialReporting({
      sales: [],
      refunds: [],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.receiptCount).toBe(0);
    expect(result.original.grossMinor).toBe(0);
    expect(result.refunded.grossMinor).toBe(0);
    expect(result.adjusted.grossMinor).toBe(0);
  });

  it("leaves mixed-payment refunds unallocated instead of inventing a split", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "mix",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 10000,
          netMinor: 8400,
          vatMinor: 1600,
          payments: [
            { method: "cash", amountMinor: 4000, currency: "TND" },
            { method: "card", amountMinor: 6000, currency: "TND" },
          ],
        }),
      ],
      refunds: [
        refund({
          eventId: "mix-r",
          receiptId: "mix",
          occurredAt: "2026-11-29T10:00:00.000Z",
          grossMinor: 10000,
          netMinor: 8400,
          vatMinor: 1600,
          refundPaymentMethod: null,
        }),
      ],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.refunded.payments.unallocatedMinor).toBe(10000);
    expect(result.refunded.payments.cashMinor).toBe(0);
    expect(result.adjusted.payments.cashMinor).toBe(4000);
  });

  it("does not invent net/VAT for amount-only historical refunds", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "hist",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 14000,
          netMinor: 11340,
          vatMinor: 2660,
        }),
      ],
      refunds: [
        refund({
          eventId: "amount-only",
          receiptId: "hist",
          occurredAt: "2026-11-29T10:00:00.000Z",
          grossMinor: 7000,
          netMinor: null,
          vatMinor: null,
        }),
      ],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.refunded.grossMinor).toBe(7000);
    expect(result.refunded.netMinor).toBe(0);
    expect(result.refunded.vatMinor).toBe(0);
    expect(result.refunded.incompleteNetVat).toBe(true);
    expect(result.adjusted.incompleteNetVat).toBe(true);
  });

  it("exposes missing product attribution instead of inventing quantities", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "no-lines",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
        }),
      ],
      refunds: [
        refund({
          eventId: "no-lines-r",
          receiptId: "no-lines",
          occurredAt: "2026-11-29T10:00:00.000Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
        }),
      ],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.unattributedOriginalGrossMinor).toBe(14000);
    expect(result.unattributedRefundedGrossMinor).toBe(14000);
    expect(result.products).toEqual([]);
  });

  it("keeps distinct SKUs that share one product name", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "a",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          lines: [
            {
              sku: "p_n7anuw9",
              productName: "BURGER",
              quantityMilli: quantityToMilli(2),
              grossMinor: 14000,
              source: "original_line",
            },
          ],
        }),
        sale({
          receiptId: "b",
          soldAt: "2026-11-29T09:01:00.000Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          lines: [
            {
              sku: "p_qmq3bcp",
              productName: "BURGER",
              quantityMilli: quantityToMilli(2),
              grossMinor: 14000,
              source: "original_line",
            },
          ],
        }),
      ],
      refunds: [],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.products).toHaveLength(2);
    const grouped = groupProductsByDisplayName(result.products);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.skuCount).toBe(2);
    expect(grouped[0]?.originalQuantityMilli).toBe(4000);
  });

  it("uses stored discounted and zero-rated amounts without catalog prices", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "disc",
          soldAt: "2026-11-29T06:45:03.075Z",
          grossMinor: 12600,
          netMinor: 10588,
          vatMinor: 2012,
          lines: [
            {
              sku: "p_n7anuw9",
              productName: "BURGER",
              quantityMilli: 2000,
              grossMinor: 12600,
              vatMinor: 2012,
              netMinor: 10588,
              source: "original_line",
            },
          ],
        }),
        sale({
          receiptId: "zero",
          soldAt: "2026-11-29T06:46:10.000Z",
          grossMinor: 3000,
          netMinor: 3000,
          vatMinor: 0,
          lines: [
            {
              sku: "p_sd5swp4",
              productName: "TAX TEST 0%",
              quantityMilli: 1000,
              grossMinor: 3000,
              vatMinor: 0,
              netMinor: 3000,
              source: "original_line",
            },
          ],
        }),
      ],
      refunds: [],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.vatMinor).toBe(2012);
    expect(result.products.find((row) => row.sku === "p_sd5swp4")?.originalGrossMinor).toBe(3000);
  });

  it("does not mix TND, LYD and EUR into one total", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "tnd",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 14000,
          currency: "TND",
        }),
        sale({
          receiptId: "eur",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 199,
          currency: "EUR",
        }),
        sale({
          receiptId: "lyd",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 5000,
          currency: "LYD",
        }),
      ],
      refunds: [],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.original.grossMinor).toBe(14000);
    expect(result.currencyPrecision).toBe(3);
    expect(result.exclusions.foreignCurrency).toBe(2);
    const eur = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "eur",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 199,
          netMinor: 167,
          vatMinor: 32,
          currency: "EUR",
          payments: [{ method: "card", amountMinor: 199, currency: "EUR" }],
        }),
      ],
      refunds: [],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "EUR",
    });
    expect(eur.currencyPrecision).toBe(2);
    expect(eur.original.grossMinor).toBe(199);
  });

  it("does not treat a refunded TND receipt as a foreign-currency exclusion", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "tnd-refunded",
          soldAt: "2026-11-30T00:14:46.677Z",
          grossMinor: 14000,
          netMinor: 11765,
          vatMinor: 2235,
          currency: "TND",
          status: "refunded",
        }),
      ],
      refunds: [
        refund({
          eventId: "e",
          receiptId: "tnd-refunded",
          occurredAt: "2026-11-30T00:17:56.129Z",
          grossMinor: 14000,
          currency: "TND",
        }),
      ],
      period: NOV30,
      timeZone: TZ,
      activeCurrency: "TND",
    });
    expect(result.exclusions.foreignCurrency).toBe(0);
    expect(result.original.receiptCount).toBe(1);
  });

  it("isolates organizations", () => {
    const result = aggregateFinancialReporting({
      sales: [
        sale({
          receiptId: "a",
          orgId: "org-a",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 1000,
          currency: "TND",
        }),
        sale({
          receiptId: "b",
          orgId: "org-b",
          soldAt: "2026-11-29T09:00:00.000Z",
          grossMinor: 9000,
          currency: "TND",
        }),
      ],
      refunds: [],
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: "org-a",
    });
    expect(result.original.grossMinor).toBe(1000);
    expect(result.original.receiptCount).toBe(1);
  });
});

describe("merchant reference datasets", () => {
  const mapped = merchantReferenceInput();

  it("reconciles 29 November 2026", () => {
    const result = aggregateFinancialReporting({
      ...mapped,
      period: NOV29,
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: "org-m",
    });
    expect(result.original.receiptCount).toBe(6);
    expect(result.original.version2ReceiptCount).toBe(4);
    expect(result.original.unversionedReceiptCount).toBe(2);
    expect(result.refunded.confirmedEventCount).toBe(4);
    expect(result.refunded.distinctReceiptCount).toBe(3);
    expect(result.counts.fullyRefundedReceiptCount).toBe(2);
    expect(result.counts.partiallyRefundedReceiptCount).toBe(1);
    expect(result.original.grossMinor).toBe(78600);
    expect(result.original.netMinor).toBe(65680);
    expect(result.original.vatMinor).toBe(12920);
    expect(result.refunded.grossMinor).toBe(35000);
    expect(result.refunded.netMinor).toBe(28775);
    expect(result.refunded.vatMinor).toBe(6225);
    expect(result.adjusted.grossMinor).toBe(43600);
    expect(result.adjusted.netMinor).toBe(36905);
    expect(result.adjusted.vatMinor).toBe(6695);
    expect(result.original.payments.cashMinor).toBe(36600);
    expect(result.original.payments.cardMinor).toBe(42000);
    expect(result.refunded.payments.cashMinor).toBe(0);
    expect(result.refunded.payments.cardMinor).toBe(35000);
    expect(result.adjusted.payments.cashMinor).toBe(36600);
    expect(result.adjusted.payments.cardMinor).toBe(7000);

    const bySku = Object.fromEntries(result.products.map((row) => [row.sku, row]));
    expect(bySku.p_n7anuw9?.originalQuantityMilli).toBe(7000);
    expect(bySku.p_qmq3bcp?.originalQuantityMilli).toBe(4000);
    expect(bySku.p_sd5swp4?.originalQuantityMilli).toBe(1000);
    expect(bySku.p_sd5swp4?.refundedQuantityMilli).toBeNull();
    expect(bySku.p_sd5swp4?.adjustedGrossMinor).toBe(3000);

    const burger = groupProductsByDisplayName(result.products).find((row) => row.productName === "BURGER");
    expect(burger?.originalQuantityMilli).toBe(11000);
    expect(burger?.refundedQuantityMilli).toBe(5000);
    expect(burger?.adjustedQuantityMilli).toBe(6000);
    expect(burger?.originalGrossMinor).toBe(75600);
    expect(burger?.refundedGrossMinor).toBe(35000);
    expect(burger?.adjustedGrossMinor).toBe(40600);
    expect(burger?.skuCount).toBe(2);
  });

  it("reconciles 30 November 2026", () => {
    const result = aggregateFinancialReporting({
      ...mapped,
      period: NOV30,
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: "org-m",
    });
    expect(result.original.receiptCount).toBe(2);
    expect(result.original.version2ReceiptCount).toBe(2);
    expect(result.refunded.confirmedEventCount).toBe(2);
    expect(result.refunded.distinctReceiptCount).toBe(2);
    expect(result.counts.fullyRefundedReceiptCount).toBe(1);
    expect(result.counts.partiallyRefundedReceiptCount).toBe(1);
    expect(result.original.grossMinor).toBe(28000);
    expect(result.original.netMinor).toBe(23530);
    expect(result.original.vatMinor).toBe(4470);
    expect(result.refunded.grossMinor).toBe(21000);
    expect(result.refunded.netMinor).toBe(17647);
    expect(result.refunded.vatMinor).toBe(3353);
    expect(result.adjusted.grossMinor).toBe(7000);
    expect(result.adjusted.netMinor).toBe(5883);
    expect(result.adjusted.vatMinor).toBe(1117);
    expect(result.original.payments.cashMinor).toBe(14000);
    expect(result.original.payments.cardMinor).toBe(14000);
    expect(result.refunded.payments.cashMinor).toBe(14000);
    expect(result.refunded.payments.cardMinor).toBe(7000);
    expect(result.adjusted.payments.cashMinor).toBe(0);
    expect(result.adjusted.payments.cardMinor).toBe(7000);

    const burger = groupProductsByDisplayName(result.products).find((row) => row.productName === "BURGER");
    expect(burger?.originalQuantityMilli).toBe(4000);
    expect(burger?.refundedQuantityMilli).toBe(3000);
    expect(burger?.adjustedQuantityMilli).toBe(1000);
    expect(burger?.originalGrossMinor).toBe(28000);
    expect(burger?.refundedGrossMinor).toBe(21000);
    expect(burger?.adjustedGrossMinor).toBe(7000);
  });

  it("reconciles the combined 29–30 November period without double-counting", () => {
    const result = aggregateFinancialReporting({
      ...mapped,
      period: NOV29_30,
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: "org-m",
    });
    expect(result.original.receiptCount).toBe(8);
    expect(result.refunded.confirmedEventCount).toBe(6);
    expect(result.original.grossMinor).toBe(106600);
    expect(result.original.netMinor).toBe(89210);
    expect(result.original.vatMinor).toBe(17390);
    expect(result.refunded.grossMinor).toBe(56000);
    expect(result.refunded.netMinor).toBe(46422);
    expect(result.refunded.vatMinor).toBe(9578);
    expect(result.adjusted.grossMinor).toBe(50600);
    expect(result.adjusted.netMinor).toBe(42788);
    expect(result.adjusted.vatMinor).toBe(7812);
    expect(result.adjusted.payments.cashMinor).toBe(36600);
    expect(result.adjusted.payments.cardMinor).toBe(14000);
  });
});
