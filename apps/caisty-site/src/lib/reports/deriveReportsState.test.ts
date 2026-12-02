import { describe, expect, it } from "vitest";
import { deriveReportsState } from "./deriveReportsState";
import { portalEn } from "../translations/portal/en";
import type { PortalReportsSummary } from "../portalApi";
import type { ReportsData } from "./types";

const baseCustomer = {
  id: "c1",
  orgId: "o1",
  name: "Alex",
  email: "alex@test.com",
  portalStatus: "active" as const,
};

function payments(cash: number, card: number) {
  return {
    cashMinor: cash,
    cardMinor: card,
    voucherMinor: 0,
    otherMinor: 0,
    unallocatedMinor: 0,
  };
}

function makePosFinancial(
  overrides: Partial<NonNullable<PortalReportsSummary["posFinancial"]>> = {},
): NonNullable<PortalReportsSummary["posFinancial"]> {
  return {
    timezone: "Europe/Berlin",
    period: { fromInclusive: "2026-07-08", toInclusive: "2026-07-08" },
    salePeriodSemantics: "original_sold_at",
    refundPeriodSemantics: "confirmed_event_occurred_at",
    currency: "TND",
    currencyPrecision: 3,
    original: {
      grossMinor: 6000,
      netMinor: 5500,
      vatMinor: 500,
      incompleteNetVat: false,
      payments: payments(6000, 0),
      receiptCount: 1,
      version2ReceiptCount: 1,
      unversionedReceiptCount: 0,
    },
    refunded: {
      grossMinor: 0,
      netMinor: 0,
      vatMinor: 0,
      incompleteNetVat: false,
      payments: payments(0, 0),
      confirmedEventCount: 0,
      distinctReceiptCount: 0,
    },
    adjusted: {
      grossMinor: 6000,
      netMinor: 5500,
      vatMinor: 500,
      incompleteNetVat: false,
      payments: payments(6000, 0),
    },
    counts: {
      unpaidCancellationCount: 0,
      unpaidCancellationAvailable: true,
      unpaidCancellationNote: "",
      fullyRefundedReceiptCount: 0,
      partiallyRefundedReceiptCount: 0,
      confirmedRefundEventCount: 0,
      distinctRefundedReceiptCount: 0,
      fullyRefundedCountSemantics: "sale_period_receipt_status",
      refundEventCountSemantics: "event_period",
    },
    averageOriginalReceiptMinor: 6000,
    exclusions: {
      foreignCurrency: 0,
      missingCurrency: 0,
      unsupportedCurrency: 0,
      invalidFinancial: 0,
      inconsistentCurrency: 0,
    },
    mixedCurrency: false,
    incompleteNetVat: false,
    cashHandoverVerified: false,
    providerPayoutVerified: false,
    fiscalReceiptsCount: 0,
    ...overrides,
  };
}

function makeReportsSummary(
  overrides: Partial<PortalReportsSummary> = {},
): PortalReportsSummary {
  return {
    timezone: "Europe/Berlin",
    period: "today",
    hasSalesData: true,
    overview: {
      revenueMinor: 6000,
      ordersCount: 1,
      receiptsCount: 1,
      refundsCount: 0,
      averageOrderMinor: 6000,
      vatMinor: 500,
      currency: "TND",
    },
    posRevenueCents: 6000,
    onlineRevenueCents: 0,
    liveOrdersCount: 1,
    onlineOrdersCount: 0,
    revenueSeries: [
      {
        label: "10:00",
        bucketStart: "1970-01-01T10:00:00.000Z",
        revenueMinor: 6000,
        ordersCount: 1,
        originalGrossMinor: 6000,
        refundedGrossMinor: 0,
        adjustedGrossMinor: 6000,
      },
    ],
    salesByHour: [
      {
        hour: 10,
        revenueMinor: 6000,
        ordersCount: 1,
        originalGrossMinor: 6000,
        refundedGrossMinor: 0,
        adjustedGrossMinor: 6000,
      },
    ],
    paymentMethods: {
      cashMinor: 6000,
      cardMinor: 0,
      voucherMinor: 0,
      otherMinor: 0,
      currency: "TND",
    },
    onlinePaymentSummary: {
      cashPaidCents: 0,
      cardPaidCents: 0,
      onlinePaidCents: 0,
      pendingCents: 0,
      currency: "TND",
    },
    topProducts: [
      {
        productName: "Coffee",
        quantity: 2,
        revenueMinor: 6000,
        category: null,
      },
    ],
    topEmployees: [],
    taxes: {
      netRevenueMinor: 5500,
      vatMinor: 500,
      grossRevenueMinor: 6000,
      fiscalReceiptsCount: 0,
      currency: "TND",
    },
    businessTrends: {
      bestSalesDay: "10:00",
      bestSalesHour: "10:00",
      largestReceiptMinor: 6000,
      mostUsedPayment: "cash",
      mostSoldProduct: "Coffee",
      currency: "TND",
    },
    posFinancial: makePosFinancial(),
    ...overrides,
  };
}

function makeData(overrides: Partial<ReportsData> = {}): ReportsData {
  return {
    devices: [],
    reportsSummary: null,
    customer: baseCustomer,
    period: "today",
    applied: { period: "today" },
    incompatibleApi: false,
    loading: false,
    error: false,
    lastSyncedAt: new Date("2026-07-08T10:00:00Z"),
    ...overrides,
  };
}

describe("deriveReportsState", () => {
  it("keeps empty state when no sales data", () => {
    const state = deriveReportsState({
      data: makeData({
        devices: [
          {
            id: "d1",
            name: "Till 1",
            deviceId: "dev-1",
            lastSeenAt: "2026-07-05T09:00:00Z",
            status: "online",
            licenseKey: "KEY",
          },
        ],
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.topProducts).toEqual([]);
    expect(state.topEmployees).toEqual([]);
    expect(state.overview.every((k) => k.value === "—")).toBe(true);
    expect(state.revenueChart.hasData).toBe(false);
    expect(state.hourlySales.bars).toHaveLength(24);
    expect(state.hourlySales.bars.every((b) => b.value === null)).toBe(true);
    expect(state.hourlySales.bars[0]?.hour).toBe("00");
    expect(state.hourlySales.bars[23]?.hour).toBe("23");
  });

  it("detects POS sync from device heartbeat", () => {
    const synced = deriveReportsState({
      data: makeData({
        devices: [
          {
            id: "d1",
            name: "Till",
            deviceId: "dev-1",
            lastSeenAt: "2026-07-05T09:00:00Z",
            status: "online",
            licenseKey: null,
          },
        ],
      }),
      t: portalEn,
      locale: "en-GB",
    });
    expect(synced.hasPosSync).toBe(true);

    const notSynced = deriveReportsState({
      data: makeData(),
      t: portalEn,
      locale: "en-GB",
    });
    expect(notSynced.hasPosSync).toBe(false);
  });

  it("fills KPIs, payments, products and chart when sales data exists", () => {
    const state = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary(),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.revenueChart.hasData).toBe(true);
    expect(state.overview.find((k) => k.id === "orders")?.value).toBe("1");
    expect(state.topProducts).toHaveLength(1);
    expect(state.topProducts[0]?.name).toBe("Coffee");
    expect(state.topProducts[0]?.rank).toBe(1);
    expect(state.topProducts[0]?.share).toBe("100%");
    expect(state.posPaymentCards.find((p) => p.id === "cash")?.tone).toBe("ok");
    expect(state.onlinePaymentCards.map((p) => p.id)).toEqual([
      "cash_paid",
      "card_paid",
      "online_paid",
      "pending",
      "paid_total",
    ]);
    expect(state.revenueBreakdown.map((k) => k.id)).toEqual([
      "original_pos",
      "pos_refunds",
      "adjusted_pos",
      "online_revenue",
      "adjusted_combined",
    ]);
    expect(state.orderBreakdown.map((k) => k.id)).toEqual([
      "all_orders",
      "pos_orders",
      "online_orders",
    ]);
    expect(state.showHourlySales).toBe(false);
    expect(state.trends.some((t) => t.id === "best_day")).toBe(false);
    expect(state.trends.some((t) => t.id === "best_hour")).toBe(true);
  });

  it("shows daily best-day trend and hourly sales for week periods", () => {
    const state = deriveReportsState({
      data: makeData({
        period: "week",
        reportsSummary: makeReportsSummary({
          period: "this_week",
          businessTrends: {
            bestSalesDay: "Mon",
            bestSalesHour: "10:00",
            largestReceiptMinor: 6000,
            mostUsedPayment: "cash",
            mostSoldProduct: "Coffee",
            currency: "TND",
          },
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.showHourlySales).toBe(true);
    expect(state.trends.find((t) => t.id === "best_day")?.value).toBe("Mon");
  });

  it("omits trends when there is no sales data", () => {
    const state = deriveReportsState({
      data: makeData(),
      t: portalEn,
      locale: "en-GB",
    });
    expect(state.trends).toEqual([]);
  });

  it("renders 24 hourly bars when sales data exists", () => {
    const state = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary({
          salesByHour: [
            {
              hour: 10,
              revenueMinor: 6000,
              ordersCount: 1,
              originalGrossMinor: 6000,
              refundedGrossMinor: 0,
              adjustedGrossMinor: 6000,
            },
          ],
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.hourlySales.bars).toHaveLength(24);
    expect(state.hourlySales.bars[0]?.hour).toBe("00");
    expect(state.hourlySales.bars[10]?.value).toBe(6000);
    expect(state.hourlySales.bars[9]?.value).toBeNull();
    expect(state.hourlySales.bars[23]?.hour).toBe("23");
  });

  it("formats TND minor units correctly (6000 → 6.000, not 60.000)", () => {
    const state = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary(),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    const revenue = state.overview.find((k) => k.id === "revenue")?.value ?? "";
    const cash = state.posPaymentCards.find((p) => p.id === "cash")?.value ?? "";
    const productRevenue = state.topProducts[0]?.revenue ?? "";
    const largestReceipt =
      state.trends.find((t) => t.id === "largest_receipt")?.value ?? "";

    expect(revenue).toContain("6.000");
    expect(revenue).not.toContain("60.000");
    expect(cash).toContain("6.000");
    expect(productRevenue).toContain("6.000");
    expect(largestReceipt).toContain("6.000");
  });

  it("formats EUR revenue with 2 decimals", () => {
    const state = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary({
          overview: {
            revenueMinor: 600,
            ordersCount: 1,
            receiptsCount: 1,
            refundsCount: 0,
            averageOrderMinor: 600,
            vatMinor: 50,
            currency: "EUR",
          },
          paymentMethods: {
            cashMinor: 600,
            cardMinor: 0,
            voucherMinor: 0,
            otherMinor: 0,
            currency: "EUR",
          },
          businessTrends: {
            bestSalesDay: "2026-07-08",
            bestSalesHour: "10:00",
            largestReceiptMinor: 600,
            mostUsedPayment: "cash",
            mostSoldProduct: "Coffee",
            currency: "EUR",
          },
          posFinancial: makePosFinancial({
            currency: "EUR",
            currencyPrecision: 2,
            original: {
              grossMinor: 600,
              netMinor: 550,
              vatMinor: 50,
              incompleteNetVat: false,
              payments: payments(600, 0),
              receiptCount: 1,
              version2ReceiptCount: 1,
              unversionedReceiptCount: 0,
            },
            adjusted: {
              grossMinor: 600,
              netMinor: 550,
              vatMinor: 50,
              incompleteNetVat: false,
              payments: payments(600, 0),
            },
            averageOriginalReceiptMinor: 600,
          }),
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.overview.find((k) => k.id === "revenue")?.value).toContain(
      "6.00",
    );
  });

  it("uses hourly charts for a custom single-day range", () => {
    const state = deriveReportsState({
      data: makeData({
        period: "custom",
        applied: { period: "custom", from: "2026-11-15", to: "2026-11-15" },
        reportsSummary: makeReportsSummary({
          period: "custom",
          from: "2026-11-15",
          to: "2026-11-15",
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });
    expect(state.revenueChart.granularity).toBe("hour");
    expect(state.showHourlySales).toBe(false);
  });

  it("formats mixed-history financial KPIs in the active business currency only", () => {
    const state = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary({
          mixedCurrency: true,
          financialCurrency: "TND",
          includedTransactionCount: 4,
          excludedTransactionCount: 2,
          excludedCurrencies: ["DZD"],
          overview: {
            revenueMinor: 107000,
            ordersCount: 6,
            receiptsCount: 6,
            refundsCount: 0,
            averageOrderMinor: 26750,
            vatMinor: 0,
            currency: "TND",
          },
          posRevenueCents: 107000,
          posFinancial: makePosFinancial({
            currency: "TND",
            original: {
              grossMinor: 107000,
              netMinor: 107000,
              vatMinor: 0,
              incompleteNetVat: false,
              payments: payments(107000, 0),
              receiptCount: 4,
              version2ReceiptCount: 4,
              unversionedReceiptCount: 0,
            },
            adjusted: {
              grossMinor: 107000,
              netMinor: 107000,
              vatMinor: 0,
              incompleteNetVat: false,
              payments: payments(107000, 0),
            },
            averageOriginalReceiptMinor: 26750,
            exclusions: {
              foreignCurrency: 2,
              missingCurrency: 0,
              unsupportedCurrency: 0,
              invalidFinancial: 0,
              inconsistentCurrency: 0,
            },
            mixedCurrency: true,
          }),
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.overview.find((k) => k.id === "orders")?.value).toBe("6");
    expect(state.overview.find((k) => k.id === "revenue")?.value).toContain("107.000");
    expect(state.overview.find((k) => k.id === "avg_order")?.value).toContain("26.750");
    expect(state.revenueBreakdown.find((k) => k.id === "adjusted_combined")?.value).toContain(
      "107.000",
    );
    expect(state.revenueChart.hasData).toBe(true);
  });

  it("maps merchant posFinancial and product reporting without treating missing finance as zero", () => {
    const finance = makePosFinancial({
      period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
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
        unpaidCancellationNote: "",
        fullyRefundedReceiptCount: 1,
        partiallyRefundedReceiptCount: 1,
        confirmedRefundEventCount: 2,
        distinctRefundedReceiptCount: 2,
        fullyRefundedCountSemantics: "sale_period_receipt_status",
        refundEventCountSemantics: "event_period",
      },
      averageOriginalReceiptMinor: 14000,
    });
    const state = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary({
          overview: {
            revenueMinor: 7000,
            ordersCount: 2,
            receiptsCount: 2,
            refundsCount: 2,
            averageOrderMinor: 14000,
            vatMinor: 1117,
            currency: "TND",
          },
          posRevenueCents: 7000,
          revenueSeries: [
            {
              label: "01:00",
              bucketStart: "1970-01-01T01:00:00.000Z",
              revenueMinor: 7000,
              ordersCount: 2,
              originalGrossMinor: 28000,
              refundedGrossMinor: 21000,
              adjustedGrossMinor: 7000,
            },
          ],
          posFinancial: finance,
          productReporting: {
            rankingBasis: "adjusted_gross",
            products: [
              {
                productKey: "sku:burger-a",
                sku: "BURGER-A",
                productName: "BURGER",
                identityKind: "sku",
                originalQuantity: 2,
                refundedQuantity: 1,
                adjustedQuantity: 1,
                originalGrossMinor: 14000,
                refundedGrossMinor: 7000,
                adjustedGrossMinor: 7000,
                quantityAttributionComplete: true,
              },
            ],
            nameGroups: [
              {
                productName: "BURGER",
                skuCount: 2,
                originalQuantity: 4,
                refundedQuantity: 3,
                adjustedQuantity: 1,
                originalGrossMinor: 28000,
                refundedGrossMinor: 21000,
                adjustedGrossMinor: 7000,
                quantityAttributionComplete: true,
              },
            ],
            unattributedOriginalGrossMinor: 0,
            unattributedRefundedGrossMinor: 0,
            unattributedAdjustedGrossMinor: 0,
          },
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });

    expect(state.revenueBreakdown.find((k) => k.id === "original_pos")?.value).toContain("28.000");
    expect(state.revenueBreakdown.find((k) => k.id === "adjusted_pos")?.value).toContain("7.000");
    expect(state.paymentBreakdown.find((row) => row.id === "card")?.adjusted).toContain("7.000");
    expect(state.taxMatrix.find((row) => row.id === "gross")?.adjusted).toContain("7.000");
    expect(state.topProducts[0]?.name).toBe("BURGER");
    expect(state.topProducts[0]?.adjustedQuantity).toBe("1");
    expect(state.skuProducts[0]?.sku).toBe("BURGER-A");
    expect(state.revenueChart.series[0]?.adjustedGrossMinor).toBe(7000);

    const missing = deriveReportsState({
      data: makeData({
        reportsSummary: makeReportsSummary({
          posFinancial: { currency: "TND" } as PortalReportsSummary["posFinancial"],
          revenueSeries: [
            {
              label: "01:00",
              bucketStart: "1970-01-01T01:00:00.000Z",
              revenueMinor: 0,
              ordersCount: 2,
            },
          ],
        }),
      }),
      t: portalEn,
      locale: "en-GB",
    });
    expect(missing.posFinancialAvailable).toBe(false);
    expect(missing.revenueBreakdown.find((k) => k.id === "adjusted_pos")?.value).toBe("—");
    expect(missing.revenueChart.hasData).toBe(false);
    expect(missing.paymentBreakdown).toEqual([]);
  });
});
