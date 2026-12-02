import { describe, expect, it } from "vitest";

import { fetchPortalRefundsPage } from "../portalRefundsPage.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const MERCHANT_CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";

describe.skipIf(!LIVE)("REFUND.4e portal refunds PostgreSQL", () => {
  it("reconciles 30 Nov 2026 confirmed refunds without treating unpaid cancels as money", async () => {
    const page = await fetchPortalRefundsPage({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: {
        kind: "custom",
        period: "custom",
        from: "2026-11-30",
        to: "2026-11-30",
      },
      eventType: "all",
    });

    expect(page.timezone).toBe("Europe/Berlin");
    expect(page.summary.confirmedRefundedGrossMinor).toBe(21000);
    expect(page.summary.confirmedRefundedNetMinor).toBe(17647);
    expect(page.summary.confirmedRefundedVatMinor).toBe(3353);
    expect(page.summary.confirmedRefundEventCount).toBe(2);
    expect(page.summary.distinctAffectedReceipts).toBe(2);
    expect(page.summary.fullyRefundedReceipts).toBe(1);
    expect(page.summary.partiallyRefundedReceipts).toBe(1);
    expect(page.summary.unpaidCancellationCount).toBe(0);
    expect(page.summary.payments.cashMinor).toBe(14000);
    expect(page.summary.payments.cardMinor).toBe(7000);
    expect(page.summary.payments.totalMinor).toBe(21000);

    const refunds = page.events.filter((e) => e.kind === "refund");
    expect(refunds.length).toBeGreaterThanOrEqual(2);
    expect(
      refunds.every((e) => e.financialApplicable && e.refundedGrossMinor != null),
    ).toBe(true);
    expect(
      page.events
        .filter((e) => e.kind === "unpaid_cancellation")
        .every((e) => e.refundedGrossMinor == null && !e.financialApplicable),
    ).toBe(true);

    const k18 = refunds.find((e) =>
      String(e.receiptNumber || "").includes("K18"),
    );
    expect(k18?.refundedGrossMinor).toBe(7000);
  }, 60_000);

  it("reconciles 29 Nov 2026 refunded gross 35000", async () => {
    const page = await fetchPortalRefundsPage({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: {
        kind: "custom",
        period: "custom",
        from: "2026-11-29",
        to: "2026-11-29",
      },
    });
    expect(page.summary.confirmedRefundedGrossMinor).toBe(35000);
    expect(page.summary.confirmedRefundEventCount).toBe(4);
  }, 60_000);
});
