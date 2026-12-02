import { describe, expect, it } from "vitest";

import { buildPortalDashboardSummaryResponse } from "../portalPosSales.js";

describe("buildPortalDashboardSummaryResponse", () => {
  it("marks hasSalesData when orders or receipts exist", () => {
    const withSales = buildPortalDashboardSummaryResponse(
      {
        todayRevenueCents: 572800,
        posRevenueCents: 520000,
        onlineRevenueCents: 52800,
        ordersToday: 10,
        liveOrdersCount: 8,
        onlineOrdersCount: 2,
        receiptsToday: 10,
        refundsCount: 0,
        averageOrderMinor: 57280,
        currency: "TND",
        mixedCurrency: false,
        financialCurrency: "TND",
        includedTransactionCount: 10,
        excludedTransactionCount: 0,
        excludedCurrencies: [],
        hasCurrencyInconsistencies: false,
        lastSynchronizationAt: "2026-07-08T10:00:00.000Z",
        taxes: {
          netRevenueMinor: 437000,
          vatMinor: 83800,
          grossRevenueMinor: 520800,
          fiscalReceiptsCount: 0,
          currency: "TND",
        },
      },
      [],
      {
        cashCents: 0,
        cardCents: 572800,
        voucherCents: 0,
        otherCents: 0,
        currency: "TND",
      },
      {
        cashPaidCents: 0,
        cardPaidCents: 52800,
        onlinePaidCents: 0,
        pendingCents: 0,
        currency: "TND",
      },
    );

    expect(withSales.hasSalesData).toBe(true);
    expect(withSales.todayRevenueCents).toBe(572800);
    expect(withSales.posRevenueCents).toBe(520000);
    expect(withSales.onlineRevenueCents).toBe(52800);
    expect(withSales.onlinePaymentSummary.cardPaidCents).toBe(52800);
    expect(withSales.ordersToday).toBe(10);
    expect(withSales.liveOrdersCount).toBe(8);
    expect(withSales.onlineOrdersCount).toBe(2);
    expect(withSales.receiptsToday).toBe(10);
    expect(withSales.currency).toBe("TND");
    expect(withSales.taxes.grossRevenueMinor).toBe(520800);
    expect(withSales.taxes.fiscalReceiptsCount).toBe(0);
    expect(withSales.mixedCurrency).toBe(false);
    expect(withSales.timezone).toBe("Europe/Berlin");
    expect(withSales.posFinancial).toBeUndefined();
  });

  it("serializes posFinancial when the reporting payload is present", () => {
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
        payments: { cashMinor: 14000, cardMinor: 14000, voucherMinor: 0, otherMinor: 0, unallocatedMinor: 0 },
        receiptCount: 2,
        version2ReceiptCount: 2,
        unversionedReceiptCount: 0,
      },
      refunded: {
        grossMinor: 21000,
        netMinor: 17647,
        vatMinor: 3353,
        incompleteNetVat: false,
        payments: { cashMinor: 14000, cardMinor: 7000, voucherMinor: 0, otherMinor: 0, unallocatedMinor: 0 },
        confirmedEventCount: 2,
        distinctReceiptCount: 2,
      },
      adjusted: {
        grossMinor: 7000,
        netMinor: 5883,
        vatMinor: 1117,
        incompleteNetVat: false,
        payments: { cashMinor: 0, cardMinor: 7000, voucherMinor: 0, otherMinor: 0, unallocatedMinor: 0 },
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

    const body = buildPortalDashboardSummaryResponse(
      {
        todayRevenueCents: 0,
        posRevenueCents: 0,
        onlineRevenueCents: 0,
        ordersToday: 2,
        liveOrdersCount: 2,
        onlineOrdersCount: 0,
        receiptsToday: 2,
        refundsCount: 2,
        averageOrderMinor: 0,
        currency: "TND",
        mixedCurrency: false,
        financialCurrency: "TND",
        includedTransactionCount: 0,
        excludedTransactionCount: 0,
        excludedCurrencies: [],
        hasCurrencyInconsistencies: false,
        lastSynchronizationAt: null,
        taxes: {
          netRevenueMinor: 5883,
          vatMinor: 1117,
          grossRevenueMinor: 7000,
          fiscalReceiptsCount: 0,
          currency: "TND",
        },
        posFinancial,
      },
      [],
      {
        cashCents: 0,
        cardCents: 0,
        voucherCents: 0,
        otherCents: 0,
        currency: "TND",
      },
      {
        cashPaidCents: 0,
        cardPaidCents: 0,
        onlinePaidCents: 0,
        pendingCents: 0,
        currency: "TND",
      },
    );

    expect(body.posFinancial).toEqual(posFinancial);
    expect(body.posFinancial?.adjusted.grossMinor).toBe(7000);
  });

  it("returns placeholder-friendly summary when no sales exist", () => {
    const empty = buildPortalDashboardSummaryResponse(
      {
        todayRevenueCents: 0,
        posRevenueCents: 0,
        onlineRevenueCents: 0,
        ordersToday: 0,
        liveOrdersCount: 0,
        onlineOrdersCount: 0,
        receiptsToday: 0,
        refundsCount: 0,
        averageOrderMinor: 0,
        currency: "EUR",
        mixedCurrency: false,
        financialCurrency: "EUR",
        includedTransactionCount: 0,
        excludedTransactionCount: 0,
        excludedCurrencies: [],
        hasCurrencyInconsistencies: false,
        lastSynchronizationAt: null,
        taxes: {
          netRevenueMinor: 0,
          vatMinor: 0,
          grossRevenueMinor: 0,
          fiscalReceiptsCount: 0,
          currency: "EUR",
        },
      },
      [],
      {
        cashCents: 0,
        cardCents: 0,
        voucherCents: 0,
        otherCents: 0,
        currency: "EUR",
      },
      {
        cashPaidCents: 0,
        cardPaidCents: 0,
        onlinePaidCents: 0,
        pendingCents: 0,
        currency: "EUR",
      },
    );

    expect(empty.hasSalesData).toBe(false);
    expect(empty.period).toBe("today");
  });
});
