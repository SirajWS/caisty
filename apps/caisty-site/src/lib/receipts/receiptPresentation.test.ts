// RECEIPT.CONSISTENCY.1a — Portal receipt presentation rules match the POS:
// VAT per rate and discounts only from stored data, never invented.
import { describe, expect, it } from "vitest";

import { buildReceiptDetailPdfModel } from "../documents/buildReceiptDetailPdfModel";
import { buildReceiptDetailDocumentLabels } from "../documents/documentLabels";
import type { PortalReceiptDetailResponse } from "../portalApi";
import { getPortalTranslations } from "../translations";
import { receiptDiscount, receiptVatBreakdown, vatRateLabel } from "./receiptPresentation";

/** K19-0004 as the Portal detail API returns it (values from PostgreSQL, read-only). */
const K19_0004 = {
  netCents: 14580,
  taxCents: 3420,
  grossCents: 18000,
  items: [
    { productName: "COLA", sku: "p_x04088d", quantity: 2, unitPriceCents: 2000, lineTotalCents: 4000, taxRateBps: 1900 },
    { productName: "BURGER", sku: "p_g3rxqnv", quantity: 2, unitPriceCents: 7000, lineTotalCents: 14000, taxRateBps: 1900 },
  ],
};

describe("receiptVatBreakdown", () => {
  it("TAX.LEGACY.1: unversioned K19-0004 is legacy → no per-rate breakdown", () => {
    expect(receiptVatBreakdown(K19_0004)).toEqual({ available: false, rows: [], legacy: true });
  });

  it("single verified rate carries the stored totals (version 2)", () => {
    expect(receiptVatBreakdown({ ...K19_0004, financialCalculationVersion: 2 })).toEqual({
      available: true,
      rows: [{ rateBps: 1900, netCents: 14580, taxCents: 3420, grossCents: 18000 }],
      legacy: false,
    });
  });

  it("missing line rates (older Cloud response) → unavailable", () => {
    const items = K19_0004.items.map(({ taxRateBps: _drop, ...rest }) => rest);
    expect(receiptVatBreakdown({ ...K19_0004, items }).available).toBe(false);
  });

  it("several rates without authoritative lines → unavailable", () => {
    const items = [{ ...K19_0004.items[0], taxRateBps: 700 }, K19_0004.items[1]];
    expect(receiptVatBreakdown({ ...K19_0004, items }).available).toBe(false);
  });

  it("several rates from authoritative lines that add up → one row per rate", () => {
    const receipt = {
      netCents: 20000,
      taxCents: 2600,
      grossCents: 22600,
      financialCalculationVersion: 2,
      authoritativeOriginalLines: [
        { taxRateBps: 1900, netCents: 10000, taxCents: 1900, itemDiscountCents: 0, cartDiscountCents: 100 },
        { taxRateBps: 700, netCents: 10000, taxCents: 700, itemDiscountCents: 50, cartDiscountCents: 0 },
      ],
    };
    expect(receiptVatBreakdown(receipt).rows.map((r) => r.rateBps)).toEqual([700, 1900]);
    expect(receiptDiscount(receipt)).toEqual({ known: true, cents: 150 });
  });

  it("authoritative lines that do not add up → unavailable", () => {
    const receipt = {
      netCents: 20001,
      taxCents: 2600,
      grossCents: 22601,
      authoritativeOriginalLines: [
        { taxRateBps: 1900, netCents: 10000, taxCents: 1900, itemDiscountCents: 0, cartDiscountCents: 0 },
        { taxRateBps: 700, netCents: 10000, taxCents: 700, itemDiscountCents: 0, cartDiscountCents: 0 },
      ],
    };
    expect(receiptVatBreakdown(receipt).available).toBe(false);
  });

  it("rate labels", () => {
    expect(vatRateLabel(1900)).toBe("19 %");
    expect(vatRateLabel(550)).toBe("5.5 %");
  });
});

describe("receiptDiscount", () => {
  it("provably zero when the lines add up to the gross (K19-0004)", () => {
    expect(receiptDiscount(K19_0004)).toEqual({ known: true, cents: 0 });
  });
  it("unknown when lines do not add up (no invented 0)", () => {
    expect(receiptDiscount({ ...K19_0004, grossCents: 17000 })).toEqual({ known: false, cents: null });
  });
});

describe("Portal receipt PDF uses the shared rules", () => {
  function detail(receipt: Partial<PortalReceiptDetailResponse["receipt"]>): PortalReceiptDetailResponse {
    return {
      receipt: {
        id: "c0672687-99da-473f-8db5-d8be2d740494",
        localReceiptId: "34fda3c9",
        receiptNumber: "R20261206-K19-0004",
        issuedAt: "2026-12-06T18:19:40.255Z",
        customer: null,
        paymentMethod: "cash",
        status: "active",
        fiscalStatus: "pending",
        amountCents: 18000,
        currency: "TND",
        deviceName: "Caisse secondaire",
        stationCode: "K19",
        cashier: "abir",
        localOrderId: "o1",
        ...K19_0004,
        ...receipt,
      } as PortalReceiptDetailResponse["receipt"],
      events: [],
      timeline: [],
      refundSummary: { originalAmountCents: 18000, refundedAmountCents: 0, refundableAmountCents: 18000, currency: "TND" },
      hasPaymentChange: false,
      printStats: { status: "unknown", printRequestCount: 0, reprintRequestCount: 0, hasOriginalPrint: false, reprintCount: 0, lastPrintAt: null, reprintActor: null },
    } as unknown as PortalReceiptDetailResponse;
  }
  const t = getPortalTranslations("en");
  const meta = { locale: "en-GB", timezone: "Europe/Berlin", currency: "TND" } as never;

  it("K19-0004 (legacy): VAT as recorded, no rate row, discount 0, seller abir", () => {
    const model = buildReceiptDetailPdfModel({ meta, labels: buildReceiptDetailDocumentLabels(t), detail: detail({}) });
    expect(model.vatBreakdown).toBeNull();
    expect(model.vatLegacy).toBe(true);
    expect(model.totals.find(([k]) => k === t.receipts.vatAsRecorded)?.[1]).toMatch(/3[.,]420/);
    const discountRow = model.totals.find(([k]) => k === t.orders.colDiscounts);
    expect(discountRow?.[1]).not.toBe("—");
    expect(model.summary.find(([k]) => k === t.receipts.colCashier)?.[1]).toBe("abir");
  });

  it("without stored line rates the PDF says the breakdown is unavailable and the discount is unknown", () => {
    const items = K19_0004.items.map(({ taxRateBps: _drop, ...rest }) => rest);
    const model = buildReceiptDetailPdfModel({
      meta,
      labels: buildReceiptDetailDocumentLabels(t),
      detail: detail({ items, grossCents: 17000, amountCents: 17000 }),
    });
    expect(model.vatBreakdown).toBeNull();
    expect(model.totals.find(([k]) => k === t.orders.colDiscounts)?.[1]).toBe("—");
  });
});

// TAX.1 — POS/Portal parity on the observed receipt shape
// (R20261208-K18-0001: 0 % 3.000 + 19 % 4.000/7.000/2.000 TND).
describe("TAX.1 Portal VAT breakdown parity", () => {
  const rates = [0, 1900, 1900, 1900];

  it("legacy multi-rate receipt without authoritative lines → unavailable", () => {
    expect(
      receiptVatBreakdown({
        netCents: 13530,
        taxCents: 2470,
        grossCents: 16000,
        items: rates.map((taxRateBps) => ({ taxRateBps })),
      }),
    ).toEqual({ available: false, rows: [], legacy: true });
  });

  it("version 2 authoritative lines → same rows as the POS receipt", () => {
    const lines = [
      { taxRateBps: 0, netCents: 3000, taxCents: 0 },
      { taxRateBps: 1900, netCents: 3361, taxCents: 639 },
      { taxRateBps: 1900, netCents: 5882, taxCents: 1118 },
      { taxRateBps: 1900, netCents: 1681, taxCents: 319 },
    ];
    expect(
      receiptVatBreakdown({
        netCents: 13924,
        taxCents: 2076,
        grossCents: 16000,
        financialCalculationVersion: 2,
        authoritativeOriginalLines: lines,
      }),
    ).toEqual({
      legacy: false,
      available: true,
      rows: [
        { rateBps: 0, netCents: 3000, taxCents: 0, grossCents: 3000 },
        { rateBps: 1900, netCents: 10924, taxCents: 2076, grossCents: 13000 },
      ],
    });
  });

  it("authoritative lines that do not add up to the stored totals → unavailable", () => {
    const lines = [
      { taxRateBps: 0, netCents: 3000, taxCents: 0 },
      { taxRateBps: 1900, netCents: 10924, taxCents: 2076 },
    ];
    expect(
      receiptVatBreakdown({ netCents: 13530, taxCents: 2470, grossCents: 16000, authoritativeOriginalLines: lines })
        .available,
    ).toBe(false);
  });
});
