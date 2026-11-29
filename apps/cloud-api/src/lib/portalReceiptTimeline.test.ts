import { describe, expect, it } from "vitest";

import { formatMinorUnits } from "../../../../packages/business-currency/src/index.ts";
import type { PortalReceiptEventRecord } from "./portalReceiptEvents.js";
import { buildPortalReceiptTimeline } from "./portalReceiptTimeline.js";
import { RECEIPT_EVENT_TYPES } from "./receiptEventTypes.js";

function event(
  partial: Partial<PortalReceiptEventRecord> &
    Pick<PortalReceiptEventRecord, "id" | "eventType">,
): PortalReceiptEventRecord {
  return {
    receiptId: "r1",
    occurredAt: "2026-11-29T10:00:00.000Z",
    actor: null,
    payload: {},
    schemaVersion: 1,
    ...partial,
  };
}

describe("TAX.1g portal receipt refund activity precision", () => {
  it("formats K17 full refund TND 14000 as 14.000 not 140.000", () => {
    const timeline = buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T09:00:00.000Z"),
      currency: "TND",
      events: [
        event({
          id: "created",
          eventType: RECEIPT_EVENT_TYPES.CREATED,
        }),
        event({
          id: "k17-refund",
          eventType: RECEIPT_EVENT_TYPES.REFUND,
          payload: { amountCents: 14000, reasonCode: "customer_request" },
        }),
      ],
    });
    const refund = timeline.find((entry) => entry.kind === "refund");
    expect(refund?.label).toBe("Refunded");
    expect(refund?.summary).toContain(formatMinorUnits(14000, "TND", "en-GB"));
    expect(refund?.summary).toMatch(/14[.,]000/);
    expect(refund?.summary).not.toMatch(/140[.,]000/);
    expect(refund?.summary).not.toMatch(/14000/);
  });

  it("formats K18 partial refund TND 7000 as 7.000 not 70.000", () => {
    const timeline = buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T09:00:00.000Z"),
      currency: "TND",
      events: [
        event({
          id: "k18-refund",
          eventType: RECEIPT_EVENT_TYPES.PARTIAL_REFUND,
          payload: { amountCents: 7000, reasonCode: "customer_request" },
        }),
      ],
    });
    const refund = timeline.find((entry) => entry.kind === "partial_refund");
    expect(refund?.label).toBe("Partial refund");
    expect(refund?.summary).toContain(formatMinorUnits(7000, "TND", "en-GB"));
    expect(refund?.summary).toMatch(/7[.,]000/);
    expect(refund?.summary).not.toMatch(/70[.,]000/);
  });

  it("formats EUR precision 2 and LYD precision 3 from stored minor units", () => {
    const eur = buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T09:00:00.000Z"),
      currency: "EUR",
      events: [
        event({
          id: "eur-refund",
          eventType: RECEIPT_EVENT_TYPES.REFUND,
          payload: { amountCents: 1400 },
        }),
      ],
    });
    const lyd = buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T09:00:00.000Z"),
      currency: "LYD",
      events: [
        event({
          id: "lyd-refund",
          eventType: RECEIPT_EVENT_TYPES.PARTIAL_REFUND,
          payload: { amountCents: 7000 },
        }),
      ],
    });
    const eurRefund = eur.find((entry) => entry.kind === "refund");
    expect(eurRefund?.summary).toContain(formatMinorUnits(1400, "EUR", "en-GB"));
    expect(eurRefund?.summary).toMatch(/14[.,]00/);
    expect(lyd.find((entry) => entry.kind === "partial_refund")?.summary).toContain(
      formatMinorUnits(7000, "LYD", "en-GB"),
    );
    expect(lyd.find((entry) => entry.kind === "partial_refund")?.summary).toMatch(
      /7[.,]000/,
    );
  });

  it("does not mutate stored refund event amounts", () => {
    const payload = { amountCents: 14000, reasonCode: "customer_request" };
    buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T09:00:00.000Z"),
      currency: "TND",
      events: [
        event({
          id: "keep",
          eventType: RECEIPT_EVENT_TYPES.REFUND,
          payload,
        }),
      ],
    });
    expect(payload.amountCents).toBe(14000);
  });
});
