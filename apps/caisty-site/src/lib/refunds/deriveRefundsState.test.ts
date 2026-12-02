import { describe, expect, it } from "vitest";
import { getPortalTranslations } from "../translations";
import { deriveRefundsState } from "./deriveRefundsState";
import type { RefundsData } from "./types";

describe("deriveRefundsState", () => {
  it("marks unpaid cancellation financial columns as n/a and keeps estimated value", () => {
    const t = getPortalTranslations("en");
    const data: RefundsData = {
      loading: false,
      error: false,
      refreshing: false,
      applied: { period: "yesterday" },
      selectedEvent: null,
      page: {
        timezone: "Europe/Berlin",
        period: "yesterday",
        from: "2026-11-30",
        to: "2026-11-30",
        summary: {
          confirmedRefundedGrossMinor: 21000,
          confirmedRefundedNetMinor: 17647,
          confirmedRefundedVatMinor: 3353,
          confirmedRefundEventCount: 2,
          distinctAffectedReceipts: 2,
          fullyRefundedReceipts: 1,
          partiallyRefundedReceipts: 1,
          unpaidCancellationCount: 0,
          unpaidCancellationAvailable: true,
          unpaidCancellationNote: "synced only",
          fullyRefundedCountSemantics: "sale_period_receipt_status",
          refundEventCountSemantics: "event_period",
          payments: {
            cashMinor: 14000,
            cardMinor: 7000,
            voucherMinor: 0,
            otherMinor: 0,
            unallocatedMinor: 0,
            totalMinor: 21000,
          },
          currency: "TND",
          currencyPrecision: 3,
          posFinancial: null as never,
        },
        events: [
          {
            kind: "refund",
            eventId: "78c366ea-efd4-4266-acd5-30425ff6fa83",
            occurredAt: "2026-11-30T12:00:00.000Z",
            eventType: "partial_refund",
            refundClassification: "partial",
            receiptId: "r1",
            receiptNumber: "R20261130-K18-0001",
            correctionDocumentId: "78c366ea-efd4-4266-acd5-30425ff6fa83",
            correctionDisplayReference: "R20261130-K18-0001:78c366ea",
            localOrderId: null,
            reason: "Wrong item",
            originalGrossMinor: 14000,
            refundedGrossMinor: 7000,
            refundedNetMinor: 5882,
            refundedVatMinor: 1118,
            cumulativeRefundedGrossMinor: 7000,
            remainingGrossMinor: 7000,
            estimatedOrderGrossMinor: null,
            paymentMethod: "card",
            originDeviceId: "d1",
            originDeviceName: "K18",
            executionDeviceId: "d1",
            executionDeviceName: "K18",
            actor: "portal:x",
            currency: "TND",
            status: "partially_refunded",
            financialApplicable: true,
            providerPayoutStatus: null,
            originalSoldAt: "2026-11-30T10:00:00.000Z",
          },
          {
            kind: "unpaid_cancellation",
            eventId: "cancel:1",
            occurredAt: "2026-11-30T11:00:00.000Z",
            eventType: "unpaid_cancellation",
            refundClassification: null,
            receiptId: null,
            receiptNumber: null,
            correctionDocumentId: null,
            correctionDisplayReference: null,
            localOrderId: "local-1",
            reason: null,
            originalGrossMinor: null,
            refundedGrossMinor: null,
            refundedNetMinor: null,
            refundedVatMinor: null,
            cumulativeRefundedGrossMinor: null,
            remainingGrossMinor: null,
            estimatedOrderGrossMinor: 5000,
            paymentMethod: null,
            originDeviceId: "d1",
            originDeviceName: "K18",
            executionDeviceId: "d1",
            executionDeviceName: "K18",
            actor: null,
            currency: "TND",
            status: "unpaid_cancellation",
            financialApplicable: false,
            providerPayoutStatus: null,
            originalSoldAt: "2026-11-30T11:00:00.000Z",
          },
        ],
        pagination: {
          total: 2,
          limit: 5,
          offset: 0,
          page: 1,
          totalPages: 1,
        },
        filterOptions: { devices: [{ id: "d1", name: "K18", stationCode: "K18" }] },
      },
    };

    const state = deriveRefundsState({ data, t, locale: "en-GB" });
    expect(state.summaryCards.find((c) => c.id === "events")?.value).toBe("2");
    expect(state.rows).toHaveLength(2);
    const unpaid = state.rows.find((row) => row.event.kind === "unpaid_cancellation");
    expect(unpaid?.refundedLabel).toBe(t.refunds.na);
    expect(unpaid?.estimatedLabel).not.toBe(t.refunds.na);
    const refund = state.rows.find((row) => row.event.kind === "refund");
    expect(refund?.refundedLabel).toMatch(/7/);
  });
});
