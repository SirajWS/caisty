import { describe, expect, it } from "vitest";

import {
  buildCorrectionDisplayReference,
  buildCorrectionReceiptDocuments,
  compareCorrectionEvents,
  isConfirmedMonetaryRefundEvent,
  paginateCorrectionDocuments,
  parseCorrectionPagination,
  summarizeCorrectionDocument,
  type CorrectionEventRecord,
  type CorrectionOriginalReceipt,
} from "../correctionReceiptDocument.js";

const RECEIPT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG = "11111111-1111-1111-1111-111111111111";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const LINE_ID = "453b9ef5-1111-4111-8111-aaaaaaaaaaaa";
const EVENT_A = "e5854ff7-439a-4284-883f-675cc70ed620";
const EVENT_B = "73fc82bd-e5de-4dc8-b2e8-7b97a1eb88b1";
const HIST_K18 = "0384eba3-3aaf-441a-bed8-072256f7db6d";
const HIST_K17 = "47e5787e-36d7-4e6b-835c-a828a6190cb7";

const v2Receipt: CorrectionOriginalReceipt = {
  id: RECEIPT_ID,
  orgId: ORG,
  deviceId: DEVICE,
  receiptNumber: "R20261129-K17-0002",
  grossCents: 14000,
  netCents: 11765,
  taxCents: 2235,
  currency: "TND",
  financialCalculationVersion: 2,
  originalPaymentMethod: "card",
};

function event(partial: {
  eventId: string;
  eventType?: string;
  occurredAt: string;
  actor?: string | null;
  deviceId?: string | null;
  payload: Record<string, unknown>;
}): CorrectionEventRecord {
  return {
    eventId: partial.eventId,
    eventType: partial.eventType ?? "partial_refund",
    occurredAt: partial.occurredAt,
    actor: partial.actor ?? "portal:cust",
    deviceId: partial.deviceId ?? DEVICE,
    payload: partial.payload,
  };
}

function v2First() {
  return event({
    eventId: EVENT_A,
    occurredAt: "2026-11-29T12:00:00.000Z",
    payload: {
      amountCents: 7000,
      netCents: 5882,
      taxCents: 1118,
      reasonCode: "customer_request",
      reasonLabel: "Customer request",
      financialStatus: "confirmed",
      payoutStatus: "recorded_not_provider_confirmed",
      financialCalculationVersion: 2,
      refundDeviceId: DEVICE,
      originalSaleDeviceId: DEVICE,
      originalPaymentMethod: "card",
      lines: [
        {
          lineIndex: 0,
          originalLineId: LINE_ID,
          productName: "Stored coffee",
          qty: 1,
          amountCents: 7000,
          taxCents: 1118,
          netCents: 5882,
          taxRateBps: 1900,
        },
      ],
    },
  });
}

function v2Second() {
  return event({
    eventId: EVENT_B,
    eventType: "refund",
    occurredAt: "2026-11-29T13:00:00.000Z",
    payload: {
      amountCents: 7000,
      netCents: 5883,
      taxCents: 1117,
      reasonCode: "wrong_item",
      reasonLabel: "Wrong item",
      financialStatus: "confirmed",
      payoutStatus: "recorded_not_provider_confirmed",
      financialCalculationVersion: 2,
      refundDeviceId: DEVICE,
      originalSaleDeviceId: DEVICE,
      originalPaymentMethod: "card",
      lines: [
        {
          lineIndex: 0,
          originalLineId: LINE_ID,
          productName: "Stored coffee",
          qty: 1,
          amountCents: 7000,
          taxCents: 1117,
          netCents: 5883,
          taxRateBps: 1900,
        },
      ],
    },
  });
}

describe("correction receipt identity", () => {
  it("maps one confirmed event to exactly one document with canonical event_id", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First(), { ...v2First(), eventType: "printed", payload: {} }],
    });
    expect(docs).toHaveLength(1);
    expect(docs[0].correctionDocumentId).toBe(EVENT_A);
    expect(docs[0].refundEventId).toBe(EVENT_A);
    expect(docs[0].displayReference).toBe(`R20261129-K17-0002:${EVENT_A}`);
    expect(docs[0].displayReferenceKind).toBe("original_receipt_number_and_event_id");
    expect(docs[0].sequenceHintStable).toBe(false);
  });

  it("returns the same canonical identity on repeated projection", () => {
    const first = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First(), v2Second()],
    });
    const second = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2Second(), v2First()],
    });
    expect(first.map((d) => d.correctionDocumentId)).toEqual(
      second.map((d) => d.correctionDocumentId),
    );
    expect(first[0].displayReference).toBe(second[0].displayReference);
    expect(first[1].displayReference).toBe(second[1].displayReference);
  });

  it("keeps display references stable when a later refund is added", () => {
    const onlyFirst = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First()],
    });
    const both = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First(), v2Second()],
    });
    expect(both[0].displayReference).toBe(onlyFirst[0].displayReference);
    expect(both[0].correctionDocumentId).toBe(onlyFirst[0].correctionDocumentId);
  });

  it("does not use C{nn} as identity because ordinals are not permanently stable", () => {
    const identity = buildCorrectionDisplayReference("R20261129-K17-0002", EVENT_A);
    expect(identity.displayReference).not.toMatch(/-C\d+$/);
    expect(identity.displayReference).toContain(EVENT_A);
  });

  it("falls back to event_id when the original receipt number is missing", () => {
    const identity = buildCorrectionDisplayReference(null, EVENT_A);
    expect(identity).toEqual({
      displayReference: EVENT_A,
      displayReferenceKind: "event_id",
    });
  });
});

describe("correction financial accuracy", () => {
  it("preserves version 2 leftover VAT 1118 then 1117 and remaining at each event", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First(), v2Second()],
    });
    expect(docs[0].refundedGrossAmountCents).toBe(7000);
    expect(docs[0].refundedNetAmountCents).toBe(5882);
    expect(docs[0].refundedVatAmountCents).toBe(1118);
    expect(docs[0].refundedQuantity).toBe(1);
    expect(docs[0].remainingGrossAmountCentsAsOfEvent).toBe(7000);
    expect(docs[0].remainingNetAmountCentsAsOfEvent).toBe(5883);
    expect(docs[0].remainingVatAmountCentsAsOfEvent).toBe(1117);
    expect(docs[0].originalVatAmountCents).toBe(2235);

    expect(docs[1].refundedGrossAmountCents).toBe(7000);
    expect(docs[1].refundedNetAmountCents).toBe(5883);
    expect(docs[1].refundedVatAmountCents).toBe(1117);
    expect(docs[1].cumulativeRefundedGrossAmountCentsAsOfEvent).toBe(14000);
    expect(docs[1].remainingGrossAmountCentsAsOfEvent).toBe(0);
    expect(docs[1].remainingNetAmountCentsAsOfEvent).toBe(0);
    expect(docs[1].remainingVatAmountCentsAsOfEvent).toBe(0);
    expect(docs[1].originalVatAmountCents).toBe(2235);
    expect(docs[0].refundedLineAllocations[0].originalLineId).toBe(LINE_ID);
    expect(docs[1].refundedLineAllocations[0].originalLineId).toBe(LINE_ID);
  });

  it("preserves historical unversioned VAT without inclusive recalculation", () => {
    const k18 = buildCorrectionReceiptDocuments({
      receipt: {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        orgId: ORG,
        deviceId: DEVICE,
        receiptNumber: "R20261129-K18-0001",
        grossCents: 14000,
        netCents: 11340,
        taxCents: 2660,
        currency: "TND",
        financialCalculationVersion: null,
        originalPaymentMethod: "cash",
      },
      events: [
        event({
          eventId: HIST_K18,
          occurredAt: "2026-11-29T10:00:00.000Z",
          payload: {
            amountCents: 7000,
            netCents: 5670,
            taxCents: 1330,
            reasonCode: "customer_request",
            lines: [{ lineIndex: 0, qty: 1, amountCents: 7000, taxCents: 1330 }],
          },
        }),
      ],
    });
    const k17 = buildCorrectionReceiptDocuments({
      receipt: {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        orgId: ORG,
        deviceId: DEVICE,
        receiptNumber: "R20261129-K17-0001",
        grossCents: 14000,
        netCents: 11340,
        taxCents: 2660,
        currency: "TND",
        financialCalculationVersion: null,
        originalPaymentMethod: "cash",
      },
      events: [
        event({
          eventId: HIST_K17,
          eventType: "refund",
          occurredAt: "2026-11-29T11:00:00.000Z",
          payload: {
            amountCents: 14000,
            netCents: 11340,
            taxCents: 2660,
            reasonCode: "wrong_item",
            lines: [{ lineIndex: 0, qty: 2, amountCents: 14000, taxCents: 2660 }],
          },
        }),
      ],
    });
    expect(k18[0].refundedVatAmountCents).toBe(1330);
    expect(k18[0].refundedNetAmountCents).toBe(5670);
    expect(k18[0].refundedQuantity).toBe(1);
    expect(k18[0].legacyReconstructed).toBe(true);
    expect(k18[0].issuanceProvenance).toBe("stored_receipt_event");
    expect(k17[0].refundedVatAmountCents).toBe(2660);
    expect(k17[0].refundedQuantity).toBe(2);
    expect(k17[0].legacyReconstructed).toBe(true);
  });

  it("does not fabricate product lines or quantities for amount-only historical refunds", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: {
        ...v2Receipt,
        financialCalculationVersion: 1,
      },
      events: [
        event({
          eventId: EVENT_A,
          eventType: "refund",
          occurredAt: "2026-11-29T10:00:00.000Z",
          payload: {
            amountCents: 5000,
            netCents: 4202,
            taxCents: 798,
            reasonCode: "customer_request",
          },
        }),
      ],
    });
    expect(docs[0].refundedLineAllocations).toEqual([]);
    expect(docs[0].refundedQuantity).toBeNull();
    expect(docs[0].incompleteLines).toBe(false);
  });

  it("leaves a missing historical tax rate missing", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: { ...v2Receipt, financialCalculationVersion: null },
      events: [
        event({
          eventId: EVENT_A,
          occurredAt: "2026-11-29T10:00:00.000Z",
          payload: {
            amountCents: 7000,
            netCents: 5670,
            taxCents: 1330,
            reasonCode: "customer_request",
            lines: [{ lineIndex: 0, qty: 1, amountCents: 7000, productName: "Item" }],
          },
        }),
      ],
    });
    expect(docs[0].refundedLineAllocations[0].storedTaxRateBps).toBeNull();
    expect(docs[0].missingFields).toContain(
      "refundedLineAllocations[0].storedTaxRateBps",
    );
  });

  it("uses TND and LYD precision 3 and EUR precision 2", () => {
    for (const [currency, precision] of [
      ["TND", 3],
      ["LYD", 3],
      ["EUR", 2],
    ] as const) {
      const docs = buildCorrectionReceiptDocuments({
        receipt: { ...v2Receipt, currency },
        events: [v2First()],
      });
      expect(docs[0].currencyPrecision).toBe(precision);
      expect(docs[0].amountUnitNote).toMatch(/millimes/);
    }
  });

  it("reports stored gross/net/VAT inconsistency instead of repairing it", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [
        event({
          eventId: EVENT_A,
          occurredAt: "2026-11-29T10:00:00.000Z",
          payload: {
            amountCents: 7000,
            netCents: 5000,
            taxCents: 1000,
            financialStatus: "confirmed",
            reasonCode: "customer_request",
          },
        }),
      ],
    });
    expect(docs[0].complete).toBe(false);
    expect(docs[0].integrityLimitations).toContain(
      "stored_refund_gross_net_vat_inconsistent",
    );
    expect(docs[0].refundedGrossAmountCents).toBe(7000);
    expect(docs[0].refundedNetAmountCents).toBe(5000);
    expect(docs[0].refundedVatAmountCents).toBe(1000);
  });
});

describe("correction historical consistency", () => {
  it("keeps the first correction remaining unchanged after a second refund", () => {
    const before = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First()],
    });
    const after = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First(), v2Second()],
    });
    expect(after[0].remainingGrossAmountCentsAsOfEvent).toBe(
      before[0].remainingGrossAmountCentsAsOfEvent,
    );
    expect(after[0].refundedVatAmountCents).toBe(1118);
    expect(after[1].remainingGrossAmountCentsAsOfEvent).toBe(0);
  });

  it("does not include a later equal-timestamp event in earlier remaining", () => {
    const earlyId = "00000000-0000-4000-8000-000000000001";
    const lateId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    const stamp = "2026-11-29T12:00:00.000Z";
    const docs = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [
        event({
          eventId: lateId,
          occurredAt: stamp,
          payload: {
            amountCents: 7000,
            netCents: 5883,
            taxCents: 1117,
            financialStatus: "confirmed",
            reasonCode: "wrong_item",
          },
        }),
        event({
          eventId: earlyId,
          occurredAt: stamp,
          payload: {
            amountCents: 7000,
            netCents: 5882,
            taxCents: 1118,
            financialStatus: "confirmed",
            reasonCode: "customer_request",
          },
        }),
      ],
    });
    expect(docs.map((d) => d.correctionDocumentId)).toEqual([earlyId, lateId]);
    expect(docs[0].remainingGrossAmountCentsAsOfEvent).toBe(7000);
    expect(docs[1].remainingGrossAmountCentsAsOfEvent).toBe(0);
    expect(docs[0].equalOccurredAtTieBreakApplied).toBe(true);
    expect(
      compareCorrectionEvents(
        { eventId: earlyId, eventType: "partial_refund", occurredAt: stamp, actor: null, deviceId: null, payload: {} },
        { eventId: lateId, eventType: "partial_refund", occurredAt: stamp, actor: null, deviceId: null, payload: {} },
      ),
    ).toBeLessThan(0);
  });

  it("does not treat current catalog names as historical facts", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [v2First()],
    });
    expect(docs[0].refundedLineAllocations[0].storedProductName).toBe("Stored coffee");
    expect(docs[0].refundedLineAllocations[0].storedProductName).not.toBe(
      "Current catalog latte",
    );
  });

  it("retrieves more than 32 confirmed correction documents with pagination", () => {
    const events = Array.from({ length: 40 }, (_, i) =>
      event({
        eventId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        occurredAt: `2026-11-29T10:${String(i).padStart(2, "0")}:00.000Z`,
        payload: {
          amountCents: 100,
          netCents: 84,
          taxCents: 16,
          financialStatus: "confirmed",
          reasonCode: "customer_request",
        },
      }),
    );
    const receipt: CorrectionOriginalReceipt = {
      ...v2Receipt,
      grossCents: 4000,
      netCents: 3360,
      taxCents: 640,
    };
    const docs = buildCorrectionReceiptDocuments({ receipt, events });
    expect(docs).toHaveLength(40);
    const page = paginateCorrectionDocuments(docs, 32, 0);
    expect(page.totalCount).toBe(40);
    expect(page.corrections).toHaveLength(32);
    const rest = paginateCorrectionDocuments(docs, 32, 32);
    expect(rest.corrections).toHaveLength(8);
    expect(rest.corrections[0].correctionDocumentId).toBe(docs[32].correctionDocumentId);
  });

  it("excludes pending, failed, rejected, and unconfirmed events", () => {
    const docs = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [
        v2First(),
        event({
          eventId: "pending000-0000-4000-8000-000000000001",
          occurredAt: "2026-11-29T14:00:00.000Z",
          payload: { amountCents: 100, financialStatus: "pending" },
        }),
        event({
          eventId: "failed000-0000-4000-8000-000000000002",
          occurredAt: "2026-11-29T14:01:00.000Z",
          payload: { amountCents: 100, financialStatus: "failed" },
        }),
        event({
          eventId: "reject000-0000-4000-8000-000000000003",
          occurredAt: "2026-11-29T14:02:00.000Z",
          payload: { amountCents: 100, financialStatus: "rejected" },
        }),
        event({
          eventId: "unconf000-0000-4000-8000-000000000004",
          occurredAt: "2026-11-29T14:03:00.000Z",
          payload: { amountCents: 100, financialStatus: "unconfirmed" },
        }),
        event({
          eventId: "cancel000-0000-4000-8000-000000000005",
          eventType: "voided",
          occurredAt: "2026-11-29T14:04:00.000Z",
          payload: { amountCents: 100 },
        }),
      ],
    });
    expect(docs).toHaveLength(1);
    expect(docs[0].correctionDocumentId).toBe(EVENT_A);
  });

  it("rejects non-refund event types as monetary correction documents", () => {
    expect(isConfirmedMonetaryRefundEvent("created", { amountCents: 100 })).toBe(false);
    expect(isConfirmedMonetaryRefundEvent("refund", { amountCents: 100 })).toBe(true);
    expect(
      isConfirmedMonetaryRefundEvent("refund", {
        amountCents: 100,
        financialStatus: "pending",
      }),
    ).toBe(false);
  });
});

describe("correction pagination contract", () => {
  it("caps limit at 100 and rejects invalid offset", () => {
    expect(parseCorrectionPagination({ limit: 500 })).toEqual({
      ok: true,
      limit: 100,
      offset: 0,
    });
    expect(parseCorrectionPagination({ offset: -1 }).ok).toBe(false);
  });
});

describe("EMP.1e correction document employee and station", () => {
  it("shows the refunding employee and Cloud station codes without changing the actor", () => {
    const base = v2First();
    const withEmployee = {
      ...base,
      payload: { ...(base.payload as Record<string, unknown>), actorEmployeeId: "emp-1", actorEmployeeName: "Khalil" },
    };
    const [doc] = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [withEmployee],
      stationCodes: new Map([[DEVICE, "K20"]]),
    });
    expect(doc.employeeId).toBe("emp-1");
    expect(doc.employeeName).toBe("Khalil");
    expect(doc.actorId).toBe("portal:cust");
    expect(doc.refundStationCode).toBe("K20");
    expect(doc.originalStationCode).toBe("K20");
  });

  it("resolves a name for refunds that stored only the employee id; older refunds stay without employee", () => {
    const base = v2First();
    const idOnly = { ...base, payload: { ...(base.payload as Record<string, unknown>), actorEmployeeId: "emp-2" } };
    const [doc] = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [idOnly],
      employeeNames: new Map([["emp-2", "Siraj"]]),
    });
    expect(doc.employeeName).toBe("Siraj");
    const [legacy] = buildCorrectionReceiptDocuments({ receipt: v2Receipt, events: [v2First()] });
    expect(legacy.employeeId).toBeNull();
    expect(legacy.employeeName).toBeNull();
    expect(legacy.refundStationCode).toBeNull();
  });
});

describe("REPORTS.UI.1 correction list summary keeps identity", () => {
  it("includes employee, audit actor and station codes in the list summary", () => {
    const base = v2First();
    const withEmployee = {
      ...base,
      payload: { ...(base.payload as Record<string, unknown>), actorEmployeeId: "emp-1", actorEmployeeName: "khalil" },
    };
    const [doc] = buildCorrectionReceiptDocuments({
      receipt: v2Receipt,
      events: [withEmployee],
      stationCodes: new Map([[DEVICE, "K20"]]),
    });
    const summary = summarizeCorrectionDocument(doc);
    expect(summary).toMatchObject({
      employeeId: "emp-1",
      employeeName: "khalil",
      actorId: "portal:cust",
      refundStationCode: "K20",
      originalStationCode: "K20",
      originalPaymentMethod: doc.originalPaymentMethod,
      refundedGrossAmountCents: doc.refundedGrossAmountCents,
    });
    const [legacy] = buildCorrectionReceiptDocuments({ receipt: v2Receipt, events: [v2First()] });
    expect(summarizeCorrectionDocument(legacy).employeeName).toBeNull();
    expect(summarizeCorrectionDocument(legacy).actorId).toBe("portal:cust");
  });
});
