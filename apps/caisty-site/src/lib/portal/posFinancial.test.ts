import { describe, expect, it } from "vitest";

import { readPortalPosFinancial } from "./posFinancial";

const valid = {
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
    unpaidCancellationNote: "",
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

describe("readPortalPosFinancial", () => {
  it("accepts a complete reporting payload", () => {
    expect(readPortalPosFinancial(valid)?.adjusted.grossMinor).toBe(7000);
  });

  it("rejects missing and malformed payloads", () => {
    expect(readPortalPosFinancial(undefined)).toBeNull();
    expect(readPortalPosFinancial(null)).toBeNull();
    expect(readPortalPosFinancial({})).toBeNull();
    expect(readPortalPosFinancial({ ...valid, original: { grossMinor: 28000 } })).toBeNull();
    expect(readPortalPosFinancial({ ...valid, currency: "" })).toBeNull();
  });
});
