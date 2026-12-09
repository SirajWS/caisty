import { describe, expect, it } from "vitest";
import { getPortalTranslations } from "../translations";
import { buildReportsDocumentLabels } from "./documentLabels";
import { buildReportsCsvContent, csvSafeCell } from "./reportsCsv";

describe("reportsCsv", () => {
  it("escapes formula-injection payloads and emits UTF-8 BOM", () => {
    expect(csvSafeCell("=1+1")).toBe("'=1+1");
    expect(csvSafeCell("+cmd")).toBe("'+cmd");
    expect(csvSafeCell("@sum")).toBe("'@sum");
    expect(csvSafeCell(-14)).toBe("-14");
    expect(csvSafeCell("-14.000")).toBe("-14.000");
    expect(csvSafeCell("-refund note")).toBe("'-refund note");

    const t = getPortalTranslations("en");
    const csv = buildReportsCsvContent({
      meta: {
        businessName: "Demo",
        storeName: "Main",
        label: "30 Nov",
        generatedAt: new Date("2026-11-30T12:00:00.000Z"),
        timezone: "Europe/Berlin",
        currency: "TND",
        locale: "en-GB",
        reportingSource: "Caisty Cloud",
        reportingScope: "organization",
      },
      labels: buildReportsDocumentLabels(t),
      summary: {
        timezone: "Europe/Berlin",
        period: "custom",
        from: "2026-11-30",
        to: "2026-11-30",
        hasSalesData: false,
        overview: {
          revenueMinor: 0,
          ordersCount: 0,
          receiptsCount: 0,
          refundsCount: 0,
          averageOrderMinor: 0,
          vatMinor: 0,
          currency: "TND",
        },
        posRevenueCents: 0,
        onlineRevenueCents: 0,
        liveOrdersCount: 0,
        onlineOrdersCount: 0,
        revenueSeries: [],
        salesByHour: [],
        paymentMethods: {
          cashMinor: 0,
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
        topProducts: [],
        topEmployees: [],
        taxes: {
          netRevenueMinor: 0,
          vatMinor: 0,
          grossRevenueMinor: 0,
          fiscalReceiptsCount: 0,
          currency: "TND",
        },
        businessTrends: {
          bestSalesDay: null,
          bestSalesHour: null,
          largestReceiptMinor: 0,
          mostUsedPayment: null,
          mostSoldProduct: null,
          currency: "TND",
        },
      },
    });

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("finance_unavailable");
    expect(csv).toContain("Europe/Berlin");
    expect(csv).toContain("TND");
    expect(csv).toContain("2026-11-30");
  });

  it("emits absolute period dates and numeric majors when finance is present", () => {
    const t = getPortalTranslations("en");
    const csv = buildReportsCsvContent({
      meta: {
        businessName: "Demo",
        storeName: "Main",
        label: "Yesterday",
        periodFrom: "2026-11-30",
        periodTo: "2026-11-30",
        generatedAt: new Date("2026-12-01T08:00:00.000Z"),
        timezone: "Europe/Berlin",
        currency: "TND",
        locale: "en-GB",
        reportingSource: "Caisty Cloud",
        reportingScope: "organization",
      },
      labels: buildReportsDocumentLabels(t),
      summary: {
        timezone: "Europe/Berlin",
        period: "yesterday",
        from: "2026-11-30",
        to: "2026-11-30",
        hasSalesData: true,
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
        onlineRevenueCents: 0,
        liveOrdersCount: 2,
        onlineOrdersCount: 0,
        revenueSeries: [
          {
            label: "01:00",
            ordersCount: 2,
            revenueMinor: 7000,
            originalGrossMinor: 28000,
            refundedGrossMinor: 21000,
            adjustedGrossMinor: 7000,
          },
        ],
        salesByHour: [],
        paymentMethods: {
          cashMinor: 0,
          cardMinor: 7000,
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
        topProducts: [],
        topEmployees: [],
        taxes: {
          netRevenueMinor: 5883,
          vatMinor: 1117,
          grossRevenueMinor: 7000,
          fiscalReceiptsCount: 2,
          currency: "TND",
        },
        businessTrends: {
          bestSalesDay: "01:00",
          bestSalesHour: "01:00",
          largestReceiptMinor: 14000,
          mostUsedPayment: "card",
          mostSoldProduct: "BURGER",
          currency: "TND",
        },
        posFinancial: {
          timezone: "Europe/Berlin",
          period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
          salePeriodSemantics: "original_sold_at",
          refundPeriodSemantics: "confirmed_event_occurred_at",
          currency: "TND",
          currencyPrecision: 3,
          incompleteNetVat: false,
          original: {
            grossMinor: 28000,
            netMinor: 23530,
            vatMinor: 4470,
            incompleteNetVat: false,
            receiptCount: 2,
            version2ReceiptCount: 2,
            unversionedReceiptCount: 0,
            payments: {
              cashMinor: 14000,
              cardMinor: 14000,
              voucherMinor: 0,
              otherMinor: 0,
              unallocatedMinor: 0,
            },
          },
          refunded: {
            grossMinor: 21000,
            netMinor: 17647,
            vatMinor: 3353,
            incompleteNetVat: false,
            confirmedEventCount: 2,
            distinctReceiptCount: 2,
            payments: {
              cashMinor: 14000,
              cardMinor: 7000,
              voucherMinor: 0,
              otherMinor: 0,
              unallocatedMinor: 0,
            },
          },
          adjusted: {
            grossMinor: 7000,
            netMinor: 5883,
            vatMinor: 1117,
            incompleteNetVat: false,
            payments: {
              cashMinor: 0,
              cardMinor: 7000,
              voucherMinor: 0,
              otherMinor: 0,
              unallocatedMinor: 0,
            },
          },
          counts: {
            unpaidCancellationCount: 0,
            unpaidCancellationAvailable: true,
            unpaidCancellationNote: "",
            confirmedRefundEventCount: 2,
            distinctRefundedReceiptCount: 2,
            fullyRefundedReceiptCount: 1,
            partiallyRefundedReceiptCount: 1,
            fullyRefundedCountSemantics: "sale_period_receipt_status",
            refundEventCountSemantics: "event_period",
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
          cashHandoverVerified: false,
          providerPayoutVerified: false,
          fiscalReceiptsCount: 2,
        },
        productReporting: {
          products: [
            {
              productKey: "p1",
              sku: "BURGER",
              productName: "=CMD",
              originalGrossMinor: 14000,
              refundedGrossMinor: 7000,
              adjustedGrossMinor: 7000,
              originalQuantity: 2,
              refundedQuantity: 1,
              adjustedQuantity: 1,
            },
          ],
        },
      } as never,
    });

    expect(csv).toContain("period_from");
    expect(csv).toContain("2026-11-30");
    expect(csv).toContain("payment_matrix");
    expect(csv).toContain("tax_matrix");
    expect(csv).toContain("period_bucket");
    expect(csv).toContain("product");
    expect(csv).toContain("'=CMD");
    expect(csv).toMatch(/financial_summary,online_revenue,,,,0.000,/);
    // Machine-readable majors — no currency symbols / NBSP grouping in money cells.
    expect(csv).not.toContain("\u00a0");
    expect(csv).not.toMatch(/\d,\d{3}\s*TND/);
    expect(csv).toContain(",28.000,");
    expect(csv).toContain(",7.000,");
  });
});
