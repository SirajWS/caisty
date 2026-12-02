import { describe, expect, it } from "vitest";

import { deriveReceiptsState } from "./deriveReceiptsState";
import { portalEn } from "../translations/portal/en";

const t = { ...portalEn, labels: portalEn.labels };

const baseReceipt = {
  id: "rcpt-1",
  localReceiptId: "local-1",
  receiptNumber: "R-100",
  issuedAt: "2026-07-14T10:00:00.000Z",
  customer: null,
  paymentMethod: "cash",
  status: "active" as const,
  fiscalStatus: "pending",
  amountCents: 5000,
  currency: "EUR",
  items: [],
  deviceName: "Till 1",
  printCount: 1,
  reprintCount: 0,
  lastEventType: "printed",
  lastEventAt: "2026-07-14T10:01:00.000Z",
  cashier: "Anna",
};

describe("deriveReceiptsState", () => {
  it("maps receipt rows with status and print metadata", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 1,
            activeCount: 1,
            printedCount: 1,
            reprintedCount: 0,
            refundsCount: 0,
            posRevenueCents: 164000,
            paymentSummary: {
              cashCents: 164000,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "TND",
            },
          },
          receipts: [baseReceipt],
          pagination: {
            total: 1,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-US",
    });

    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0]?.status).toBe("Active");
    expect(state.receipts[0]?.printCount).toBe("1");
    expect(state.receipts[0]?.lastEvent).toBe("Print requested");
    expect(state.receipts[0]?.cashier).toBe("Anna");
    expect(state.receipts[0]?.reprintCount).toBe("0");
    expect(state.summary.find((k) => k.id === "receipts_today")?.value).toBe("1");
    expect(state.summary.find((k) => k.id === "pos_revenue")).toBeUndefined();
    expect(state.posFinancialAvailable).toBe(false);
    expect(state.financeRevenue.find((row) => row.id === "adjusted")?.value).toBe("—");
  });

  it("maps receipt events chronologically in detail state", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 1,
            activeCount: 1,
            printedCount: 1,
            reprintedCount: 1,
            refundsCount: 0,
            posRevenueCents: 164000,
            paymentSummary: {
              cashCents: 5000,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "EUR",
            },
          },
          receipts: [baseReceipt],
          pagination: {
            total: 1,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: {
          receipt: {
            ...baseReceipt,
            localOrderId: "ord-1",
            netCents: 4200,
            taxCents: 800,
            grossCents: 5000,
          },
          events: [
            {
              id: "e1",
              receiptId: "rcpt-1",
              eventType: "created",
              occurredAt: "2026-07-14T10:00:00.000Z",
              actor: null,
              payload: {},
              schemaVersion: 1,
            },
            {
              id: "e2",
              receiptId: "rcpt-1",
              eventType: "printed",
              occurredAt: "2026-07-14T10:01:00.000Z",
              actor: "Anna",
              payload: {},
              schemaVersion: 1,
            },
          ],
          printStats: {
            status: "print_requested",
            printRequestCount: 1,
            reprintRequestCount: 0,
            hasOriginalPrint: true,
            reprintCount: 0,
            lastPrintAt: "2026-07-14T10:01:00.000Z",
            reprintActor: "Anna",
          },
          timeline: [
            {
              id: "e1",
              kind: "created",
              label: "Created",
              occurredAt: "2026-07-14T10:00:00.000Z",
              actor: null,
              summary: null,
            },
            {
              id: "e2",
              kind: "printed",
              label: "Printed",
              occurredAt: "2026-07-14T10:01:00.000Z",
              actor: "Anna",
              summary: null,
            },
          ],
          refundSummary: {
            originalAmountCents: 5000,
            refundedAmountCents: 0,
            refundableAmountCents: 5000,
            currency: "EUR",
          },
          hasPaymentChange: false,
        },
        detailReceiptId: "rcpt-1",
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-US",
    });

    expect(state.events.map((e) => e.label)).toEqual([
      "Created",
      "Print requested",
    ]);
    expect(state.printStats.originalPrint).toBe("Print requested");
    expect(state.printStats.reprintCount).toBe("0");
    expect(state.printStats.reprintActor).toBe("Anna");
    expect(state.summary).toHaveLength(4);
  });

  it("labels the receipts count KPI with the applied custom range instead of today", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "custom",
          from: "2026-11-01",
          to: "2026-11-15",
          summary: {
            receiptsCount: 2,
            activeCount: 2,
            printedCount: 2,
            reprintedCount: 0,
            refundsCount: 0,
            posRevenueCents: 1000,
            paymentSummary: {
              cashCents: 1000,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "EUR",
            },
          },
          receipts: [baseReceipt],
          pagination: {
            total: 1,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: {
          period: "custom",
          from: "2026-11-01",
          to: "2026-11-15",
        },
        lastSyncedAt: null,
      },
      t,
      locale: "en-US",
    });

    const countKpi = state.summary.find((k) => k.id === "receipts_today");
    expect(countKpi?.label).toContain("Receipts");
    expect(countKpi?.label).not.toBe("Receipts today");
    expect(countKpi?.label).toMatch(/November/);
  });

  it("shows active-currency POS revenue while keeping receipt row currencies", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 6,
            activeCount: 6,
            printedCount: 0,
            reprintedCount: 0,
            refundsCount: 0,
            posRevenueCents: 107000,
            mixedCurrency: true,
            financialCurrency: "TND",
            includedTransactionCount: 4,
            excludedTransactionCount: 2,
            excludedCurrencies: ["DZD"],
            hasCurrencyInconsistencies: false,
            paymentSummary: {
              cashCents: 107000,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "TND",
            },
          },
          receipts: [
            baseReceipt,
            { ...baseReceipt, id: "rcpt-2", currency: "TND", amountCents: 5000 },
          ],
          pagination: {
            total: 2,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-GB",
    });

    expect(state.financeRevenue.find((row) => row.id === "adjusted")?.value).toBe("—");
    expect(state.financialUnavailableNotice).toBeTruthy();
    expect(state.receipts[0]?.amount).toMatch(/EUR|€/);
    expect(state.receipts[1]?.amount).toContain("5.000");
  });

  it("does not crash on an unsupported historical receipt currency", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 1,
            activeCount: 1,
            printedCount: 0,
            reprintedCount: 0,
            refundsCount: 0,
            posRevenueCents: 600,
            paymentSummary: {
              cashCents: 600,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "XYZ",
            },
          },
          receipts: [{ ...baseReceipt, currency: "XYZ", amountCents: 600 }],
          pagination: {
            total: 1,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-GB",
    });

    expect(state.receipts[0]?.amount).toBe("600 XYZ");
    expect(state.financeRevenue.find((row) => row.id === "original")?.value).toBe("—");
  });

  it("shows Unknown cashier and print status for historical receipts without events", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 1,
            activeCount: 1,
            printedCount: 0,
            reprintedCount: 0,
            refundsCount: 0,
            posRevenueCents: 5000,
            paymentSummary: {
              cashCents: 5000,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "EUR",
            },
          },
          receipts: [
            {
              ...baseReceipt,
              cashier: null,
              printCount: 0,
              reprintCount: 0,
              printStatus: "unknown",
              lastEventType: null,
              lastEventAt: null,
              stationCode: "K11",
            },
          ],
          pagination: {
            total: 1,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-US",
    });

    expect(state.receipts[0]?.cashier).toBe("Not recorded");
    expect(state.receipts[0]?.printCount).toBe("Unknown");
    expect(state.receipts[0]?.reprintCount).toBe("Unknown");
    expect(state.receipts[0]?.lastEvent).toBe("Unknown");
  });

  it("maps period posFinancial to original/refunded/adjusted totals and receipt remaining amounts", () => {
    const payments = (cash: number, card: number) => ({
      cashMinor: cash,
      cardMinor: card,
      voucherMinor: 0,
      otherMinor: 0,
      unallocatedMinor: 0,
    });
    const posFinancial = {
      timezone: "Europe/Berlin",
      period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
      salePeriodSemantics: "original_sold_at" as const,
      refundPeriodSemantics: "confirmed_event_occurred_at" as const,
      currency: "TND",
      currencyPrecision: 3,
      original: {
        grossMinor: 28000,
        netMinor: 23530,
        vatMinor: 4470,
        incompleteNetVat: false,
        payments: payments(14000, 14000),
        receiptCount: 2,
        version2ReceiptCount: 2,
        unversionedReceiptCount: 0,
      },
      refunded: {
        grossMinor: 21000,
        netMinor: 17647,
        vatMinor: 3353,
        incompleteNetVat: false,
        payments: payments(14000, 7000),
        confirmedEventCount: 2,
        distinctReceiptCount: 2,
      },
      adjusted: {
        grossMinor: 7000,
        netMinor: 5883,
        vatMinor: 1117,
        incompleteNetVat: false,
        payments: payments(0, 7000),
      },
      counts: {
        unpaidCancellationCount: 0,
        unpaidCancellationAvailable: true,
        unpaidCancellationNote: "synced only",
        fullyRefundedReceiptCount: 1,
        partiallyRefundedReceiptCount: 1,
        confirmedRefundEventCount: 2,
        distinctRefundedReceiptCount: 2,
        fullyRefundedCountSemantics: "sale_period_receipt_status" as const,
        refundEventCountSemantics: "event_period" as const,
      },
      averageOriginalReceiptMinor: 14000,
      exclusions: {
        foreignCurrency: 0,
        missingCurrency: 0,
        unsupportedCurrency: 0,
        invalidFinancial: 0,
        inconsistentCurrency: 0,
      },
      mixedCurrency: false,
      incompleteNetVat: false,
      cashHandoverVerified: false as const,
      providerPayoutVerified: false as const,
      fiscalReceiptsCount: 0,
    };

    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 0,
            activeCount: 0,
            printedCount: 2,
            reprintedCount: 0,
            refundsCount: 2,
            posRevenueCents: 0,
            excludedTransactionCount: 0,
            financialCurrency: "TND",
            paymentSummary: {
              cashCents: 14000,
              cardCents: 14000,
              voucherCents: 0,
              otherCents: 0,
              currency: "TND",
            },
            posFinancial,
          },
          posFinancial,
          receipts: [
            {
              ...baseReceipt,
              id: "k18",
              receiptNumber: "R20261130-K18-0001",
              paymentMethod: "card",
              status: "partial_refund",
              amountCents: 14000,
              currency: "TND",
              refundedAmountCents: 7000,
              remainingAmountCents: 7000,
            },
            {
              ...baseReceipt,
              id: "k17",
              receiptNumber: "R20261130-K17-0001",
              paymentMethod: "cash",
              status: "refunded",
              amountCents: 14000,
              currency: "TND",
              refundedAmountCents: 14000,
              remainingAmountCents: 0,
            },
          ],
          pagination: {
            total: 2,
            limit: 1,
            offset: 0,
            page: 1,
            totalPages: 2,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-GB",
    });

    expect(state.financeRevenue.find((row) => row.id === "original")?.value).toContain("28.000");
    expect(state.financeRevenue.find((row) => row.id === "refunded")?.value).toContain("21.000");
    expect(state.financeRevenue.find((row) => row.id === "adjusted")?.value).toContain("7.000");
    expect(state.financeActivity.find((row) => row.id === "partial")?.value).toBe("1");
    expect(state.financeActivity.find((row) => row.id === "full")?.value).toBe("1");
    expect(state.paymentBreakdown.find((row) => row.id === "cash")?.adjusted).toContain("0.000");
    expect(state.paymentBreakdown.find((row) => row.id === "card")?.adjusted).toContain("7.000");
    expect(state.paymentBreakdown.find((row) => row.id === "total")?.adjusted).toContain("7.000");
    expect(state.summary.find((k) => k.id === "active")?.value).toBe("0");
    expect(state.receipts[0]?.status).toBe("Partial refund");
    expect(state.receipts[0]?.remainingAmount).toContain("7.000");
    expect(state.receipts[1]?.status).toBe("Refunded");
    expect(state.receipts[1]?.remainingAmount).toContain("0.000");
  });

  it("does not treat malformed posFinancial as zero revenue", () => {
    const state = deriveReceiptsState({
      data: {
        customer: { id: "c1", email: "a@b.com", name: "Test" } as never,
        page: {
          timezone: "Europe/Berlin",
          period: "today",
          summary: {
            receiptsCount: 2,
            activeCount: 0,
            printedCount: 0,
            reprintedCount: 0,
            refundsCount: 2,
            posRevenueCents: 0,
            paymentSummary: {
              cashCents: 0,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "TND",
            },
            posFinancial: { currency: "TND" } as never,
          },
          receipts: [baseReceipt],
          pagination: {
            total: 1,
            limit: 5,
            offset: 0,
            page: 1,
            totalPages: 1,
          },
        },
        detail: null,
        detailReceiptId: null,
        detailLoading: false,
        loading: false,
        error: false,
        incompatibleApi: false,
        applied: { period: "today" },
        lastSyncedAt: null,
      },
      t,
      locale: "en-GB",
    });

    expect(state.posFinancialAvailable).toBe(false);
    expect(state.financeRevenue.find((row) => row.id === "adjusted")?.value).toBe("—");
    expect(state.paymentBreakdown).toEqual([]);
  });
});
