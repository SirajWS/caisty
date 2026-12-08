import { describe, expect, it, vi } from "vitest";

import { getPortalTranslations } from "../translations";
import { buildDocumentMeta } from "./documentMeta";
import { buildCorrectionReceiptDocumentLabels } from "./documentLabels";
import {
  buildCorrectionReceiptPdfModel,
  renderCorrectionReceiptPdf,
} from "./correctionReceiptDocument";
import { buildReceiptDetailPdfModel } from "./buildReceiptDetailPdfModel";
import { buildReceiptDetailDocumentLabels } from "./documentLabels";
import type { PortalCorrectionReceiptDocument } from "../portalApi";

const EVENT_A = "e5854ff7-439a-4284-883f-675cc70ed620";
const EVENT_B = "73fc82bd-e5de-4dc8-b2e8-7b97a1eb88b1";
const LINE_ID = "453b9ef5-0a7c-4039-81db-41197ab7b717";

function meta(currency = "TND") {
  return buildDocumentMeta({
    identity: {
      businessName: "Current Cafe",
      storeName: "Current Store",
    },
    period: { label: "29 Nov 2026" },
    generatedAt: new Date("2026-11-29T18:00:00.000Z"),
    timezone: "Africa/Tunis",
    currency,
    locale: "en-GB",
  });
}

function baseDoc(
  overrides: Partial<PortalCorrectionReceiptDocument> &
    Pick<
      PortalCorrectionReceiptDocument,
      | "correctionDocumentId"
      | "refundedGrossAmountCents"
      | "refundedNetAmountCents"
      | "refundedVatAmountCents"
    >,
): PortalCorrectionReceiptDocument {
  return {
    displayReference: `R20261129-K17-0002:${overrides.correctionDocumentId}`,
    displayReferenceKind: "original_receipt_number_and_event_id",
    unstableOrdinalHint: 1,
    sequenceHintStable: false,
    refundEventId: overrides.correctionDocumentId,
    originalReceiptId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    originalReceiptNumber: "R20261129-K17-0002",
    organizationId: "org",
    eventType: "partial_refund",
    occurredAt: "2026-11-29T12:00:00.000Z",
    refundReasonCode: "customer_request",
    refundReasonLabel: "Customer request",
    refundReasonText: null,
    actorId: "portal:cust",
    refundDeviceId: "33333333-3333-3333-3333-333333333333",
    originalSaleDeviceId: "33333333-3333-3333-3333-333333333333",
    providerPayoutStatus: "recorded_not_provider_confirmed",
    refundClassification: "partial",
    currency: "TND",
    currencyPrecision: 3,
    financialCalculationVersion: 2,
    originalGrossAmountCents: 14000,
    originalNetAmountCents: 11765,
    originalVatAmountCents: 2235,
    originalPaymentMethod: "card",
    refundedQuantity: 1,
    refundedLineAllocations: [
      {
        originalLineId: LINE_ID,
        originalLineIndex: 0,
        storedProductName: "Stored coffee",
        storedTaxRateBps: 1900,
        storedUnitAmountCents: 7000,
        refundedQuantity: 1,
        refundedGrossAmountCents: overrides.refundedGrossAmountCents,
        refundedNetAmountCents: overrides.refundedNetAmountCents,
        refundedVatAmountCents: overrides.refundedVatAmountCents,
      },
    ],
    cumulativeRefundedGrossAmountCentsAsOfEvent: 7000,
    cumulativeRefundedNetAmountCentsAsOfEvent: 5882,
    cumulativeRefundedVatAmountCentsAsOfEvent: 1118,
    remainingGrossAmountCentsAsOfEvent: 7000,
    remainingNetAmountCentsAsOfEvent: 5883,
    remainingVatAmountCentsAsOfEvent: 1117,
    complete: true,
    legacyReconstructed: false,
    incompleteLines: false,
    issuanceProvenance: "cloud_confirmed_event",
    equalOccurredAtTieBreakApplied: false,
    missingFields: [],
    integrityLimitations: [],
    amountUnitNote: "millimes",
    ...overrides,
  };
}

describe("correction receipt PDF model", () => {
  const t = getPortalTranslations("en");
  const labels = buildCorrectionReceiptDocumentLabels(t);

  it("uses VAT 1118 then 1117 for sequential version 2 refunds", () => {
    const first = buildCorrectionReceiptPdfModel({
      meta: meta(),
      labels,
      document: baseDoc({
        correctionDocumentId: EVENT_A,
        refundedGrossAmountCents: 7000,
        refundedNetAmountCents: 5882,
        refundedVatAmountCents: 1118,
      }),
    });
    const second = buildCorrectionReceiptPdfModel({
      meta: meta(),
      labels,
      document: baseDoc({
        correctionDocumentId: EVENT_B,
        refundedGrossAmountCents: 7000,
        refundedNetAmountCents: 5883,
        refundedVatAmountCents: 1117,
        refundClassification: "final",
        eventType: "refund",
        refundReasonCode: "wrong_item",
        refundReasonLabel: "Wrong item",
        remainingGrossAmountCentsAsOfEvent: 0,
      }),
    });
    expect(first.totals.find(([k]) => k === labels.refundedVat)?.[1]).toMatch(/1[.,]118/);
    expect(first.totals.find(([k]) => k === labels.refundedVat)?.[1]).toMatch(/-/);
    expect(second.totals.find(([k]) => k === labels.refundedVat)?.[1]).toMatch(/1[.,]117/);
    expect(first.classification).toBe("Partial refund");
    expect(second.classification).toBe("Final refund");
    expect(first.containsRemaining).toBe(false);
    expect(JSON.stringify(first.totals)).not.toMatch(/remaining/i);
    expect(JSON.stringify(first.header)).toContain(EVENT_A);
    expect(first.header.some(([, v]) => v.includes("R20261129-K17-0002"))).toBe(
      true,
    );
  });

  it("preserves historical VAT 2660 and 1330 without fabricating quantities", () => {
    const full = buildCorrectionReceiptPdfModel({
      meta: meta(),
      labels,
      document: baseDoc({
        correctionDocumentId: "47e5787e-36d7-4e6b-835c-a828a6190cb7",
        originalReceiptNumber: "R20261129-K17-0001",
        displayReference:
          "R20261129-K17-0001:47e5787e-36d7-4e6b-835c-a828a6190cb7",
        refundedGrossAmountCents: 14000,
        refundedNetAmountCents: 11340,
        refundedVatAmountCents: 2660,
        refundedQuantity: 2,
        refundClassification: "final",
        financialCalculationVersion: null,
        legacyReconstructed: true,
        refundedLineAllocations: [
          {
            originalLineId: null,
            originalLineIndex: 0,
            storedProductName: "BURGER",
            storedTaxRateBps: null,
            storedUnitAmountCents: null,
            refundedQuantity: 2,
            refundedGrossAmountCents: 14000,
            refundedNetAmountCents: 11340,
            refundedVatAmountCents: 2660,
          },
        ],
      }),
    });
    expect(full.totals.find(([k]) => k === labels.refundedGross)?.[1]).toMatch(/14[.,]000/);
    expect(full.totals.find(([k]) => k === labels.refundedVat)?.[1]).toMatch(/2[.,]660/);
    expect(full.notices.some((n) => n === labels.historicalReconstruction)).toBe(
      true,
    );

    const partial = buildCorrectionReceiptPdfModel({
      meta: meta(),
      labels,
      document: baseDoc({
        correctionDocumentId: "0384eba3-3aaf-441a-bed8-072256f7db6d",
        originalReceiptNumber: "R20261129-K18-0001",
        displayReference:
          "R20261129-K18-0001:0384eba3-3aaf-441a-bed8-072256f7db6d",
        refundedGrossAmountCents: 7000,
        refundedNetAmountCents: 5670,
        refundedVatAmountCents: 1330,
        financialCalculationVersion: null,
        legacyReconstructed: true,
      }),
    });
    expect(partial.totals.find(([k]) => k === labels.refundedGross)?.[1]).toMatch(/7[.,]000/);
    expect(partial.totals.find(([k]) => k === labels.refundedVat)?.[1]).toMatch(/1[.,]330/);
  });

  it("does not invent lines for amount-only refunds or convert missing amounts to zero", () => {
    const model = buildCorrectionReceiptPdfModel({
      meta: meta(),
      labels,
      document: baseDoc({
        correctionDocumentId: EVENT_A,
        refundedGrossAmountCents: 5000,
        refundedNetAmountCents: null,
        refundedVatAmountCents: null,
        refundedQuantity: null,
        refundedLineAllocations: [],
        incompleteLines: false,
        complete: false,
      }),
    });
    expect(model.amountOnly).toBe(true);
    expect(model.products.body).toEqual([]);
    expect(model.totals.find(([k]) => k === labels.refundedNet)?.[1]).toBe(
      labels.unavailable,
    );
    expect(model.totals.find(([k]) => k === labels.refundedNet)?.[1]).not.toMatch(
      /0[.,]000/,
    );
  });

  it("prints the provider payout notice and wraps long identifiers in generated PDF output", () => {
    const longName = "Very long stored historical product name ".repeat(8);
    const { pdf, filename, model } = renderCorrectionReceiptPdf({
      meta: meta(),
      labels,
      document: baseDoc({
        correctionDocumentId: EVENT_A,
        refundedGrossAmountCents: 7000,
        refundedNetAmountCents: 5882,
        refundedVatAmountCents: 1118,
        refundedLineAllocations: [
          {
            originalLineId: LINE_ID,
            originalLineIndex: 0,
            storedProductName: longName,
            storedTaxRateBps: 1900,
            storedUnitAmountCents: null,
            refundedQuantity: 1,
            refundedGrossAmountCents: 3500,
            refundedNetAmountCents: 2941,
            refundedVatAmountCents: 559,
          },
          {
            originalLineId: LINE_ID,
            originalLineIndex: 1,
            storedProductName: "Second line",
            storedTaxRateBps: null,
            storedUnitAmountCents: null,
            refundedQuantity: 1,
            refundedGrossAmountCents: 3500,
            refundedNetAmountCents: 2941,
            refundedVatAmountCents: 559,
          },
        ],
      }),
    });
    const output = pdf.output();
    expect(filename).toContain(EVENT_A);
    expect(model.notices).toContain(labels.payoutNotConfirmed);
    expect(output).toContain(EVENT_A);
    expect(pdf.doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(model.products.body).toHaveLength(2);
    expect(model.products.body[1]?.[5]).toBe(labels.unavailable);
  });

  it("does not POST or change original receipt PDF totals", () => {
    const post = vi.fn();
    vi.stubGlobal("fetch", post);
    const original = buildReceiptDetailPdfModel({
      meta: meta(),
      labels: buildReceiptDetailDocumentLabels(t),
      detail: {
        receipt: {
          id: "r",
          localReceiptId: "r",
          receiptNumber: "R20261129-K17-0002",
          issuedAt: "2026-11-29T10:00:00.000Z",
          customer: null,
          paymentMethod: "card",
          status: "refunded",
          fiscalStatus: "signed",
          amountCents: 14000,
          currency: "TND",
          items: [],
          deviceName: "K17",
          localOrderId: "1",
          netCents: 11765,
          taxCents: 2235,
          grossCents: 14000,
        },
        events: [],
        timeline: [],
        refundSummary: {
          originalAmountCents: 14000,
          refundedAmountCents: 14000,
          refundableAmountCents: 0,
          currency: "TND",
        },
        hasPaymentChange: false,
        printStats: {
          reprintCount: 0,
          lastPrintAt: null,
          hasOriginalPrint: true,
        },
      },
    });
    const totals = Object.fromEntries(original.totals);
    expect(totals.Gross).toMatch(/14[.,]000/);
    // TAX.LEGACY.1: unversioned receipt → stored VAT shown unchanged as recorded.
    expect(totals["VAT (as recorded)"]).toMatch(/2[.,]235/);
    expect(post).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("correction translations", () => {
  it("covers English, German, French and Arabic correction copy", () => {
    expect(getPortalTranslations("en").receipts.correctionReceipt).toBe(
      "Correction receipt",
    );
    expect(getPortalTranslations("de").receipts.correctionReceipt).toBe(
      "Korrekturbeleg",
    );
    expect(getPortalTranslations("fr").receipts.correctionReceipt).toBe(
      "Reçu de correction",
    );
    expect(getPortalTranslations("ar").receipts.correctionReceipt).toBe(
      "إيصال التصحيح",
    );
    expect(getPortalTranslations("en").receipts.pdfArabicLimitation).toContain(
      "PDF.1",
    );
    expect(getPortalTranslations("ar").receipts.pdfArabicLimitation).toContain(
      "PDF.1",
    );
  });
});
