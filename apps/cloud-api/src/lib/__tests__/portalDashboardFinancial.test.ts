import { describe, expect, it } from "vitest";

import { aggregateFinancialReporting } from "../financialReporting.js";
import {
  reportingCalendarBounds,
  serializePortalPosFinancial,
  type PortalPosFinancialSummary,
} from "../portalFinancialReportingLoad.js";
import { applyPosFinancialToReceiptsSummary } from "../portalReceiptsPage.js";

describe("dashboard financial period bounds", () => {
  it("maps today and custom ranges without using browser time", () => {
    const today = reportingCalendarBounds("today", new Date("2026-11-30T08:00:00.000Z"));
    expect(today).toEqual({ fromInclusive: "2026-11-30", toInclusive: "2026-11-30" });
    const custom = reportingCalendarBounds({
      kind: "custom",
      period: "custom",
      from: "2026-11-29",
      to: "2026-11-30",
    });
    expect(custom).toEqual({ fromInclusive: "2026-11-29", toInclusive: "2026-11-30" });
  });

  it("maps this_week to the ISO Monday through Berlin today", () => {
    const week = reportingCalendarBounds(
      "this_week",
      new Date("2026-11-26T08:00:00.000Z"),
    );
    expect(week).toEqual({ fromInclusive: "2026-11-23", toInclusive: "2026-11-26" });
  });

  it("maps this_month from the first calendar day", () => {
    const month = reportingCalendarBounds(
      "this_month",
      new Date("2026-11-30T08:00:00.000Z"),
    );
    expect(month).toEqual({ fromInclusive: "2026-11-01", toInclusive: "2026-11-30" });
  });

  it("serializes a refund-only negative adjusted day", () => {
    const aggregated = aggregateFinancialReporting({
      sales: [],
      refunds: [
        {
          eventId: "e1",
          receiptId: "r1",
          occurredAt: "2026-11-30T10:00:00.000Z",
          eventType: "refund",
          financialStatus: "confirmed",
          grossMinor: 7000,
          netMinor: 5882,
          vatMinor: 1118,
          currency: "TND",
          refundPaymentMethod: "card",
        },
      ],
      period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
      timeZone: "Europe/Berlin",
      activeCurrency: "TND",
    });
    const dto = serializePortalPosFinancial(aggregated, {
      unpaidCancellationCount: 0,
      fiscalReceiptsCount: 0,
    });
    expect(dto.adjusted.grossMinor).toBe(-7000);
    expect(dto.refunded.confirmedEventCount).toBe(1);
    expect(dto.original.receiptCount).toBe(0);
    expect(dto.cashHandoverVerified).toBe(false);
  });
});

describe("receipts posFinancial overlay", () => {
  it("does not classify refunded TND receipts as foreign-currency exclusions", () => {
    const next = applyPosFinancialToReceiptsSummary(
      {
        receiptsCount: 0,
        activeCount: 0,
        printedCount: 0,
        reprintedCount: 0,
        refundsCount: 2,
        posRevenueCents: 0,
        mixedCurrency: true,
        financialCurrency: "TND",
        includedTransactionCount: 0,
        excludedTransactionCount: 2,
        excludedCurrencies: ["TND"],
        hasCurrencyInconsistencies: false,
        paymentSummary: {
          cashCents: 14000,
          cardCents: 14000,
          voucherCents: 0,
          otherCents: 0,
          currency: "TND",
        },
      },
      {
        currency: "TND",
        mixedCurrency: false,
        exclusions: {
          foreignCurrency: 0,
          missingCurrency: 0,
          unsupportedCurrency: 0,
          invalidFinancial: 0,
          inconsistentCurrency: 0,
        },
      } as PortalPosFinancialSummary,
    );
    expect(next.excludedTransactionCount).toBe(0);
    expect(next.excludedCurrencies).toEqual([]);
    expect(next.posRevenueCents).toBe(0);
  });
});
