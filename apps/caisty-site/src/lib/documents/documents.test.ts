import { describe, expect, it } from "vitest";

import { buildOrdersDocumentLabels, buildReportsDocumentLabels } from "./documentLabels";
import { buildOrdersPdfModel } from "./buildOrdersPdfModel";
import { buildReportsPdfModel } from "./buildReportsPdfModel";
import {
  buildOrdersPdfFilename,
  buildReceiptPdfFilename,
  buildReportsPdfFilename,
} from "./index";
import { sanitizeFilenamePart } from "./formatters";
import type { OrdersDocumentInput } from "./types";
import type { PortalOrdersResponse } from "../portalApi";
import { getPortalTranslations } from "../translations";

function sampleSales(): PortalOrdersResponse {
  return {
    timezone: "Europe/Berlin",
    period: "today",
    summary: {
      allOrdersCount: 3,
      liveOrdersCount: 2,
      onlineOrdersCount: 1,
      receiptsCount: 2,
      refundsCount: 0,
      hasOpenShift: true,
      ordersCount: 3,
      revenueCents: 4500,
      posRevenueCents: 3000,
      onlineRevenueCents: 1500,
      averageOrderMinor: 1500,
      openShift: {
        shiftId: "s1",
        status: "open",
        cashier: "Anna",
        deviceName: "POS-1",
        businessDate: "2026-07-16",
        startedAt: "2026-07-16T08:00:00.000Z",
        durationMinutes: 120,
        openingFloatMinor: 0,
        currency: "EUR",
      },
      paymentSummary: {
        cashCents: 1000,
        cardCents: 2000,
        voucherCents: 0,
        otherCents: 0,
        currency: "EUR",
      },
      onlinePaymentSummary: {
        cashPaidCents: 500,
        cardPaidCents: 400,
        onlinePaidCents: 600,
        pendingCents: 250,
        currency: "EUR",
      },
    },
    orders: [
      {
        id: "pos-1",
        localOrderId: "T100",
        deviceId: "d1",
        soldAt: "2026-07-16T10:00:00.000Z",
        businessDate: "2026-07-16",
        rawStatus: "completed",
        normalizedStatus: "completed",
        statusLabel: "Completed",
        status: "completed",
        paymentMethod: "cash",
        paymentStatus: "paid",
        paymentDisplay: "Cash · Paid",
        amountCents: 1000,
        currency: "EUR",
        cashier: "Anna",
        deviceName: "POS-1",
        receiptId: "r1",
        receiptNumber: "R-001",
        receiptStatus: "active",
        refundedAmountCents: 0,
        hasPaymentChange: false,
        lines: [],
        timeline: [],
        orderSource: "pos",
        isProviderOrder: false,
        platform: null,
        providerName: null,
        providerOrderId: null,
        customerName: null,
        customerPhone: null,
        customerEmail: null,
        deliveryAddress: null,
        customerNote: null,
        detailsSummary: null,
      },
      {
        id: "pos-2",
        localOrderId: "T101",
        deviceId: "d1",
        soldAt: "2026-07-16T11:00:00.000Z",
        businessDate: "2026-07-16",
        rawStatus: "cancelled",
        normalizedStatus: "cancelled",
        statusLabel: "Cancelled",
        status: "cancelled",
        paymentMethod: "card",
        paymentStatus: "cancelled",
        paymentDisplay: "Cancelled",
        amountCents: 2000,
        currency: "EUR",
        cashier: "Anna",
        deviceName: "POS-1",
        receiptId: null,
        receiptNumber: null,
        receiptStatus: null,
        refundedAmountCents: 0,
        hasPaymentChange: false,
        lines: [],
        timeline: [],
        orderSource: "pos",
        isProviderOrder: false,
        platform: null,
        providerName: null,
        providerOrderId: null,
        customerName: null,
        customerPhone: null,
        customerEmail: null,
        deliveryAddress: null,
        customerNote: null,
        detailsSummary: null,
      },
    ],
    providerOrders: [
      {
        id: "on-1",
        localOrderId: "W-55",
        deviceId: "online",
        soldAt: "2026-07-16T12:00:00.000Z",
        businessDate: "2026-07-16",
        rawStatus: "accepted",
        normalizedStatus: "accepted",
        statusLabel: "Accepted",
        status: "accepted",
        paymentMethod: "online",
        paymentStatus: "paid",
        paymentDisplay: "Paid Online",
        amountCents: 1500,
        currency: "EUR",
        cashier: null,
        deviceName: "",
        receiptId: null,
        receiptNumber: null,
        receiptStatus: null,
        refundedAmountCents: 0,
        hasPaymentChange: false,
        lines: [],
        timeline: [],
        orderSource: "provider",
        isProviderOrder: true,
        platform: "Web",
        providerName: "Lieferando",
        providerOrderId: "LF-1",
        customerName: "Max",
        customerPhone: null,
        customerEmail: null,
        deliveryAddress: null,
        customerNote: null,
        detailsSummary: "Burger",
      },
    ],
    receipts: [
      {
        id: "r1",
        localReceiptId: "lr1",
        receiptNumber: "R-001",
        issuedAt: "2026-07-16T10:01:00.000Z",
        customer: null,
        paymentMethod: "cash",
        status: "active",
        fiscalStatus: "signed",
        amountCents: 1000,
        currency: "EUR",
        items: [],
      },
    ],
    recentOrders: [],
  };
}

function buildInput(
  sales: PortalOrdersResponse = sampleSales(),
): OrdersDocumentInput {
  const t = getPortalTranslations("en");
  return {
    meta: {
      businessName: "Demo GmbH",
      storeName: "Main",
      label: "Today",
      generatedAt: new Date("2026-07-16T14:00:00.000Z"),
      timezone: "Europe/Berlin",
      currency: "EUR",
      locale: "en-US",
    },
    labels: buildOrdersDocumentLabels(t),
    sales,
  };
}

describe("document export filenames", () => {
  it("sanitizes unsafe filename parts", () => {
    expect(sanitizeFilenamePart("This week")).toBe("this-week");
    expect(sanitizeFilenamePart("7 days / test")).toBe("7-days-test");
  });

  it("builds stable report and order filenames", () => {
    const generatedAt = new Date("2026-07-08T12:00:00.000Z");

    expect(buildReportsPdfFilename("Today", generatedAt)).toBe(
      "caisty-reports-today-2026-07-08.pdf",
    );
    expect(buildOrdersPdfFilename(generatedAt, "Today")).toBe(
      "caisty-orders-today-2026-07-08.pdf",
    );
    expect(buildReceiptPdfFilename("R-001", generatedAt)).toBe(
      "caisty-receipt-r-001-2026-07-08.pdf",
    );
  });
});

describe("buildOrdersPdfModel", () => {
  it("passes POS and Online KPIs plus revenue from portal summary", () => {
    const model = buildOrdersPdfModel(buildInput());

    expect(model.orderSummary).toEqual(
      expect.arrayContaining([
        ["All orders", "3"],
        ["POS orders", "2"],
        ["Online orders", "1"],
        ["Receipts", "2"],
        ["Refunds", "0"],
      ]),
    );
    expect(model.orderSummary.some(([label]) => label === "Open shift")).toBe(
      true,
    );

    const revenueMap = Object.fromEntries(model.revenueSummary);
    expect(revenueMap["POS revenue"]).toBe("—");
    expect(revenueMap["Online revenue"]).toMatch(/15[,.]00/);
    expect(revenueMap["Total revenue"]).toBe("—");
    expect(revenueMap["Authoritative POS financial reporting is unavailable. Totals are not shown as zero."]).toBe("—");
  });

  it("renders POS payment summary once with Total and no duplicate totals section fields", () => {
    const model = buildOrdersPdfModel(buildInput());
    const labels = model.posPaymentSummary.map(([label]) => label);

    expect(labels).toEqual([
      "Cash",
      "Card",
      "Voucher",
      "Other",
      "Total",
    ]);
    expect(labels.filter((l) => l === "Cash")).toHaveLength(1);

    const posMap = Object.fromEntries(model.posPaymentSummary);
    expect(posMap.Total).toBe("—");
  });

  it("includes Online Payment Summary with Pending separate from Paid Total", () => {
    const model = buildOrdersPdfModel(buildInput());
    const onlineMap = Object.fromEntries(model.onlinePaymentSummary);

    expect(onlineMap["Online revenue"]).toMatch(/15[,.]00/);
    expect(onlineMap["Cash paid"]).toMatch(/5[,.]00/);
    expect(onlineMap["Card paid"]).toMatch(/4[,.]00/);
    expect(onlineMap["Paid online"]).toMatch(/6[,.]00/);
    expect(onlineMap.Pending).toMatch(/2[,.]50/);
    // Paid Total = 500+400+600 = 1500 — pending excluded
    expect(onlineMap["Paid total"]).toMatch(/15[,.]00/);
    expect(model.onlineRevenueHint).toBe("Completed online sales only");
  });

  it("formats empty online payment summaries with the business currency", () => {
    const sales = sampleSales();
    sales.summary.paymentSummary.currency = "TND";
    sales.summary.onlinePaymentSummary = {
      cashPaidCents: 0,
      cardPaidCents: 0,
      onlinePaidCents: 0,
      pendingCents: 0,
      currency: "EUR",
    };
    sales.summary.onlineRevenueCents = 0;
    const model = buildOrdersPdfModel(buildInput(sales));
    const onlineMap = Object.fromEntries(model.onlinePaymentSummary);
    expect(onlineMap["Cash paid"]).toContain("0.000");
    expect(onlineMap["Paid total"]).toContain("0.000");
    expect(onlineMap["Cash paid"]).not.toMatch(/€/);
  });

  it("exports POS and Online orders as separate tables with portal status/payment text", () => {
    const model = buildOrdersPdfModel(buildInput());

    expect(model.posOrders.title).toBe("POS orders");
    expect(model.onlineOrders.title).toBe("Online orders");
    expect(model.posOrders.body).toHaveLength(2);
    expect(model.onlineOrders.body).toHaveLength(1);

    const cancelled = model.posOrders.body.find((row) => row[1] === "T101");
    expect(cancelled?.[2]).toBe("Cancelled");

    const paidCash = model.posOrders.body.find((row) => row[1] === "T100");
    expect(paidCash?.[3]).toBe("Cash");

    const online = model.onlineOrders.body[0];
    expect(online?.[2]).toBe("Lieferando");
    expect(online?.[3]).toBe("Max");
    expect(online?.[4]).toBe("Accepted");
    expect(online?.[5]).toBe("Paid Online");
  });

  it("uses full API order lists, not a five-row portal page slice", () => {
    const manyPos = Array.from({ length: 12 }, (_, i) => ({
      ...sampleSales().orders[0]!,
      id: `pos-${i}`,
      localOrderId: `T${200 + i}`,
    }));
    const sales = {
      ...sampleSales(),
      orders: manyPos,
      summary: {
        ...sampleSales().summary,
        liveOrdersCount: 12,
        allOrdersCount: 13,
      },
    };
    const model = buildOrdersPdfModel(buildInput(sales));

    expect(model.exportsFullOrderLists).toBe(true);
    expect(model.posOrders.body).toHaveLength(12);
  });

  it("prints translated card method without a raw Paid suffix", () => {
    const sales = sampleSales();
    sales.orders[0] = {
      ...sales.orders[0]!,
      paymentMethod: "card",
      paymentDisplay: "Card · Paid",
    };
    const model = buildOrdersPdfModel(buildInput(sales));
    expect(model.posOrders.body[0]?.[3]).toBe("Card");
  });
});

describe("buildOrderDetailPdfModel", () => {
  it("prints POS and online orders with portal status/payment text", async () => {
    const { buildOrderDetailPdfModel } = await import("./buildOrderDetailPdfModel");
    const { buildOrderDetailDocumentLabels } = await import("./documentLabels");
    const t = getPortalTranslations("en");
    const labels = buildOrderDetailDocumentLabels(t);
    const base = sampleSales().orders[0]!;
    const online = sampleSales().providerOrders[0]!;

    const posModel = buildOrderDetailPdfModel({
      meta: buildInput().meta,
      labels,
      order: {
        ...base,
        payments: [{ method: "cash", amountCents: 1000, currency: "EUR", paidAt: null }],
        receipt: null,
        receiptTimeline: [],
        discountCents: 0,
        taxCents: 190,
        netCents: 810,
        queueNumber: null,
        tableName: null,
        notes: null,
      },
    });
    expect(posModel.status).toBe("Completed");
    expect(posModel.payment).toBe("Cash · Paid");
    expect(posModel.products.body.length).toBe(0);

    const cancelled = buildOrderDetailPdfModel({
      meta: buildInput().meta,
      labels,
      order: {
        ...sampleSales().orders[1]!,
        payments: [],
        receipt: null,
        receiptTimeline: [],
        discountCents: 0,
        taxCents: 0,
        netCents: 2000,
        queueNumber: null,
        tableName: null,
        notes: null,
      },
    });
    expect(cancelled.status).toBe("Cancelled");

    const onlineModel = buildOrderDetailPdfModel({
      meta: buildInput().meta,
      labels,
      order: {
        ...online,
        payments: [],
        receipt: null,
        receiptTimeline: [],
        discountCents: 0,
        taxCents: 0,
        netCents: 1500,
        queueNumber: null,
        tableName: null,
        notes: null,
      },
    });
    expect(onlineModel.payment).toBe("Paid Online");
    expect(onlineModel.customer.some(([k, v]) => k === "Provider" && v === "Lieferando")).toBe(
      true,
    );
  });
});

describe("buildReceiptDetailPdfModel", () => {
  it("includes items, totals and print stats; no fiscal pending note (F-06)", async () => {
    const { buildReceiptDetailPdfModel } = await import(
      "./buildReceiptDetailPdfModel"
    );
    const { buildReceiptDetailDocumentLabels } = await import("./documentLabels");
    const t = getPortalTranslations("en");
    const model = buildReceiptDetailPdfModel({
      meta: buildInput().meta,
      labels: buildReceiptDetailDocumentLabels(t),
      detail: {
        receipt: {
          id: "r1",
          localReceiptId: "lr1",
          receiptNumber: "R-100",
          issuedAt: "2026-07-16T10:00:00.000Z",
          customer: null,
          paymentMethod: "card",
          status: "active",
          fiscalStatus: "pending",
          amountCents: 2500,
          currency: "EUR",
          items: [
            {
              productName: "Pizza",
              sku: "P1",
              quantity: 1,
              unitPriceCents: 2500,
              lineTotalCents: 2500,
            },
          ],
          deviceName: "POS-1",
          localOrderId: "T100",
          netCents: 2100,
          taxCents: 400,
          grossCents: 2500,
        },
        events: [],
        timeline: [
          {
            id: "e1",
            kind: "created",
            label: "Created",
            occurredAt: "2026-07-16T10:00:00.000Z",
            actor: null,
            summary: null,
          },
        ],
        refundSummary: {
          originalAmountCents: 2500,
          refundedAmountCents: 0,
          refundableAmountCents: 2500,
          currency: "EUR",
        },
        hasPaymentChange: false,
        printStats: {
          status: "reprint_requested",
          printRequestCount: 1,
          reprintRequestCount: 2,
          hasOriginalPrint: true,
          reprintCount: 2,
          lastPrintAt: "2026-07-16T11:00:00.000Z",
          reprintActor: "Register B",
        },
      },
    });

    expect(model.showFiscalPending).toBe(false);
    expect(model.products.body[0]?.[0]).toBe("Pizza");
    expect(model.printStats.find(([k]) => k === "Reprint requests")?.[1]).toBe(
      "2",
    );
    expect(model.activity).toHaveLength(1);
  });

  it("formats TND/EUR/LYD receipt totals from stored minor units", async () => {
    const { buildReceiptDetailPdfModel } = await import(
      "./buildReceiptDetailPdfModel"
    );
    const { buildReceiptDetailDocumentLabels } = await import("./documentLabels");
    const t = getPortalTranslations("en");
    const labels = buildReceiptDetailDocumentLabels(t);
    const tnd = buildReceiptDetailPdfModel({
      meta: { ...buildInput().meta, currency: "TND", locale: "en-GB" },
      labels,
      detail: {
        receipt: {
          id: "k18",
          localReceiptId: "k18",
          receiptNumber: "R20261129-K18-0001",
          issuedAt: "2026-11-29T10:00:00.000Z",
          customer: null,
          paymentMethod: "card",
          status: "partial_refund",
          fiscalStatus: "signed",
          amountCents: 14000,
          currency: "TND",
          items: [
            {
              productName: "BURGER",
              sku: "B1",
              quantity: 2,
              unitPriceCents: 7000,
              lineTotalCents: 14000,
            },
          ],
          deviceName: "K18",
          localOrderId: "1",
          netCents: 11340,
          taxCents: 2660,
          grossCents: 14000,
        },
        events: [],
        timeline: [
          {
            id: "created",
            kind: "created",
            label: "Created",
            occurredAt: "2026-11-29T10:00:00.000Z",
            actor: null,
            summary: null,
          },
          {
            id: "partial",
            kind: "partial_refund",
            label: "Partial refund",
            occurredAt: "2026-11-29T11:00:00.000Z",
            actor: null,
            summary: "TND 7.000",
          },
        ],
        refundSummary: {
          originalAmountCents: 14000,
          refundedAmountCents: 7000,
          refundableAmountCents: 7000,
          currency: "TND",
        },
        hasPaymentChange: false,
        printStats: {
          status: "created",
          printRequestCount: 1,
          reprintRequestCount: 0,
          hasOriginalPrint: true,
          reprintCount: 0,
          lastPrintAt: null,
          reprintActor: null,
        },
      },
    });
    const totals = Object.fromEntries(tnd.totals);
    expect(totals.Net).toMatch(/11[.,]340/);
    // TAX.LEGACY.1: unversioned receipt → stored VAT shown unchanged as recorded.
    expect(totals["VAT (as recorded)"]).toMatch(/2[.,]660/);
    expect(totals.Gross).toMatch(/14[.,]000/);
    expect(totals.Gross).not.toMatch(/140[.,]000/);
    expect(tnd.activity.some(([, text]) => /Partial refund — TND 7\.000/.test(text))).toBe(
      true,
    );
    expect(tnd.activity.some(([, text]) => /TND 70\.000/.test(text))).toBe(false);

    const k17 = buildReceiptDetailPdfModel({
      meta: { ...buildInput().meta, currency: "TND", locale: "en-GB" },
      labels,
      detail: {
        receipt: {
          id: "k17",
          localReceiptId: "k17",
          receiptNumber: "R20261129-K17-0001",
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
          netCents: 11340,
          taxCents: 2660,
          grossCents: 14000,
        },
        events: [],
        timeline: [
          {
            id: "full",
            kind: "refund",
            label: "Refunded",
            occurredAt: "2026-11-29T11:00:00.000Z",
            actor: null,
            summary: "TND 14.000",
          },
        ],
        refundSummary: {
          originalAmountCents: 14000,
          refundedAmountCents: 14000,
          refundableAmountCents: 0,
          currency: "TND",
        },
        hasPaymentChange: false,
        printStats: {
          status: "created",
          printRequestCount: 1,
          reprintRequestCount: 0,
          hasOriginalPrint: true,
          reprintCount: 0,
          lastPrintAt: null,
          reprintActor: null,
        },
      },
    });
    expect(k17.activity.some(([, text]) => /Refunded — TND 14\.000/.test(text))).toBe(
      true,
    );
    expect(k17.activity.some(([, text]) => /TND 140\.000/.test(text))).toBe(false);

    const v2 = buildReceiptDetailPdfModel({
      meta: { ...buildInput().meta, currency: "TND", locale: "en-GB" },
      labels,
      detail: {
        receipt: {
          id: "v2",
          localReceiptId: "v2",
          receiptNumber: "R-V2",
          issuedAt: "2026-11-29T10:00:00.000Z",
          customer: null,
          paymentMethod: "card",
          status: "active",
          fiscalStatus: "signed",
          amountCents: 14000,
          currency: "TND",
          items: [],
          deviceName: "K18",
          localOrderId: "2",
          financialCalculationVersion: 2,
          netCents: 11765,
          taxCents: 2235,
          grossCents: 14000,
        },
        events: [],
        timeline: [],
        refundSummary: {
          originalAmountCents: 14000,
          refundedAmountCents: 0,
          refundableAmountCents: 14000,
          currency: "TND",
        },
        hasPaymentChange: false,
        printStats: {
          status: "created",
          printRequestCount: 0,
          reprintRequestCount: 0,
          hasOriginalPrint: false,
          reprintCount: 0,
          lastPrintAt: null,
          reprintActor: null,
        },
      },
    });
    const v2Totals = Object.fromEntries(v2.totals);
    expect(v2Totals.Net).toMatch(/11[.,]765/);
    expect(v2Totals.Tax).toMatch(/2[.,]235/);

    const eur = buildReceiptDetailPdfModel({
      meta: { ...buildInput().meta, currency: "EUR", locale: "en-GB" },
      labels,
      detail: {
        receipt: {
          id: "eur",
          localReceiptId: "eur",
          receiptNumber: "R-EUR",
          issuedAt: "2026-11-29T10:00:00.000Z",
          customer: null,
          paymentMethod: "card",
          status: "refunded",
          fiscalStatus: "signed",
          amountCents: 1400,
          currency: "EUR",
          items: [],
          deviceName: "POS",
          localOrderId: "3",
          netCents: 1177,
          taxCents: 223,
          grossCents: 1400,
        },
        events: [],
        timeline: [
          {
            id: "eur-refund",
            kind: "refund",
            label: "Refunded",
            occurredAt: "2026-11-29T11:00:00.000Z",
            actor: null,
            summary: "€14.00",
          },
        ],
        refundSummary: {
          originalAmountCents: 1400,
          refundedAmountCents: 1400,
          refundableAmountCents: 0,
          currency: "EUR",
        },
        hasPaymentChange: false,
        printStats: {
          status: "created",
          printRequestCount: 0,
          reprintRequestCount: 0,
          hasOriginalPrint: false,
          reprintCount: 0,
          lastPrintAt: null,
          reprintActor: null,
        },
      },
    });
    expect(Object.fromEntries(eur.totals).Gross).toMatch(/14[.,]00/);
    expect(eur.activity[0]?.[1]).toContain("€14.00");

    const lyd = buildReceiptDetailPdfModel({
      meta: { ...buildInput().meta, currency: "LYD", locale: "en-GB" },
      labels,
      detail: {
        receipt: {
          id: "lyd",
          localReceiptId: "lyd",
          receiptNumber: "R-LYD",
          issuedAt: "2026-11-29T10:00:00.000Z",
          customer: null,
          paymentMethod: "cash",
          status: "active",
          fiscalStatus: "signed",
          amountCents: 14000,
          currency: "LYD",
          items: [],
          deviceName: "POS",
          localOrderId: "4",
          netCents: 11765,
          taxCents: 2235,
          grossCents: 14000,
        },
        events: [],
        timeline: [],
        refundSummary: {
          originalAmountCents: 14000,
          refundedAmountCents: 0,
          refundableAmountCents: 14000,
          currency: "LYD",
        },
        hasPaymentChange: false,
        printStats: {
          status: "created",
          printRequestCount: 0,
          reprintRequestCount: 0,
          hasOriginalPrint: false,
          reprintCount: 0,
          lastPrintAt: null,
          reprintActor: null,
        },
      },
    });
    expect(Object.fromEntries(lyd.totals).Gross).toMatch(/14[.,]000/);
  });
});

describe("buildReceiptsListPdfModel", () => {
  it("exports summary KPIs, payment summary, and full receipt list", async () => {
    const { buildReceiptsListPdfModel } = await import(
      "./buildReceiptsListPdfModel"
    );
    const { buildReceiptsListDocumentLabels } = await import("./documentLabels");
    const t = getPortalTranslations("en");
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: `r-${i}`,
      localReceiptId: `lr-${i}`,
      receiptNumber: `R-${i}`,
      issuedAt: "2026-07-16T10:00:00.000Z",
      customer: null,
      paymentMethod: "cash",
      status: "active" as const,
      fiscalStatus: "signed",
      amountCents: 1000,
      currency: "EUR",
      items: [],
      deviceName: "POS-1",
      printCount: 1,
      reprintCount: 0,
      lastEventType: "printed",
      lastEventAt: "2026-07-16T10:01:00.000Z",
      cashier: "Anna",
    }));

    const model = buildReceiptsListPdfModel({
      meta: buildInput().meta,
      labels: buildReceiptsListDocumentLabels(t),
      page: {
        timezone: "Europe/Berlin",
        period: "custom",
        from: "2026-11-01",
        to: "2026-11-15",
        summary: {
          receiptsCount: 8,
          activeCount: 8,
          printedCount: 8,
          reprintedCount: 0,
          refundsCount: 0,
          posRevenueCents: 8000,
          paymentSummary: {
            cashCents: 8000,
            cardCents: 0,
            voucherCents: 0,
            otherCents: 0,
            currency: "EUR",
          },
        },
        receipts: many,
        pagination: {
          total: 8,
          limit: 5,
          offset: 0,
          page: 1,
          totalPages: 2,
        },
      },
    });

    expect(model.exportsFullList).toBe(true);
    expect(model.table.body).toHaveLength(8);
    expect(model.summary.some(([k]) => k === "Original POS revenue")).toBe(true);
    expect(model.summary.find(([k]) => k === "Original POS revenue")?.[1]).toBe("—");
    expect(model.payments.map(([k]) => k)).toEqual([
      "Cash",
      "Card",
      "Voucher",
      "Other",
      "Total",
    ]);
    expect(model.payments.map(([, v]) => v)).toEqual(["—", "—", "—", "—", "—"]);
  });

  it("EMP.SALES.1 shows the original seller in its own column, never the station", async () => {
    const { buildReceiptsListPdfModel } = await import("./buildReceiptsListPdfModel");
    const { buildReceiptsListDocumentLabels } = await import("./documentLabels");
    for (const lang of ["en", "de", "fr", "ar"] as const) {
      const t = getPortalTranslations(lang);
      const labels = buildReceiptsListDocumentLabels(t);
      const base = {
        localReceiptId: "lr", issuedAt: "2026-07-16T10:00:00.000Z", customer: null,
        paymentMethod: "cash", status: "active" as const, fiscalStatus: "signed", amountCents: 1000,
        currency: "EUR", items: [], printCount: 0, reprintCount: 0, lastEventType: null, lastEventAt: null,
      };
      const model = buildReceiptsListPdfModel({
        meta: buildInput().meta,
        labels,
        page: {
          timezone: "Europe/Berlin", period: "custom", from: "2026-07-16", to: "2026-07-16",
          summary: {
            receiptsCount: 2, activeCount: 2, printedCount: 0, reprintedCount: 0, refundsCount: 0, posRevenueCents: 2000,
            paymentSummary: { cashCents: 2000, cardCents: 0, voucherCents: 0, otherCents: 0, currency: "EUR" },
          },
          receipts: [
            { ...base, id: "a", receiptNumber: "R-A", deviceName: "POS-1", stationCode: "K01", cashier: "Ada Seller" },
            { ...base, id: "b", receiptNumber: "R-B", deviceName: null, stationCode: "K02", cashier: null },
          ],
          pagination: { total: 2, limit: 50, offset: 0, page: 1, totalPages: 1 },
        },
      });
      const cashierCol = model.table.head.indexOf(labels.colCashier);
      expect(cashierCol, lang).toBeGreaterThan(-1);
      expect(model.table.body[0][cashierCol]).toBe("Ada Seller");
      expect(model.table.body[1][cashierCol]).toBe(t.receipts.cashierNotRecorded);
      expect(model.table.body[1][cashierCol]).not.toBe("K02");
      expect(model.table.body.every((row) => row.length === model.table.head.length)).toBe(true);
    }
  });

  it("uses posFinancial adjusted totals instead of legacy zero revenue", async () => {
    const { buildReceiptsListPdfModel } = await import(
      "./buildReceiptsListPdfModel"
    );
    const { buildReceiptsListDocumentLabels } = await import("./documentLabels");
    const t = getPortalTranslations("en");
    const payments = (cash: number, card: number) => ({
      cashMinor: cash,
      cardMinor: card,
      voucherMinor: 0,
      otherMinor: 0,
      unallocatedMinor: 0,
    });
    const posFinancial = {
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

    const model = buildReceiptsListPdfModel({
      meta: buildInput().meta,
      labels: buildReceiptsListDocumentLabels(t),
      page: {
        timezone: "Europe/Berlin",
        period: "today",
        summary: {
          receiptsCount: 2,
          activeCount: 0,
          printedCount: 2,
          reprintedCount: 0,
          refundsCount: 2,
          posRevenueCents: 0,
          paymentSummary: {
            cashCents: 14000,
            cardCents: 14000,
            voucherCents: 0,
            otherCents: 0,
            currency: "TND",
          },
          posFinancial,
        },
        receipts: [
          {
            id: "k18",
            localReceiptId: "k18",
            receiptNumber: "R20261130-K18-0001",
            issuedAt: "2026-11-30T10:00:00.000Z",
            customer: null,
            paymentMethod: "card",
            status: "partial_refund",
            fiscalStatus: "signed",
            amountCents: 14000,
            currency: "TND",
            items: [],
            deviceName: "K18",
            printCount: 1,
            reprintCount: 0,
            lastEventType: "partial_refund",
            lastEventAt: "2026-11-30T10:10:00.000Z",
            cashier: "A",
          },
        ],
        pagination: {
          total: 2,
          limit: 5,
          offset: 0,
          page: 1,
          totalPages: 1,
        },
      },
    });

    const summary = Object.fromEntries(model.summary);
    expect(summary["Original POS revenue"]).toMatch(/28[,.]000/);
    expect(summary["Adjusted POS revenue"]).toMatch(/7[,.]000/);
    const pay = Object.fromEntries(model.payments);
    expect(pay.Total).toMatch(/7[,.]000/);
    expect(pay.Card).toMatch(/7[,.]000/);
  });
});

function samplePosFinancial(overrides: Record<string, unknown> = {}) {
  const payments = (cash: number, card: number) => ({
    cashMinor: cash,
    cardMinor: card,
    voucherMinor: 0,
    otherMinor: 0,
    unallocatedMinor: 0,
  });
  return {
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
    averageOriginalReceiptMinor: 14000,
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
    exclusions: {
      foreignCurrency: 0,
      missingCurrency: 0,
      unsupportedCurrency: 0,
      invalidFinancial: 0,
      inconsistentCurrency: 0,
    },
    incompleteNetVat: false,
    mixedCurrency: false,
    cashHandoverVerified: false as const,
    providerPayoutVerified: false as const,
    fiscalReceiptsCount: 2,
    ...overrides,
  };
}

describe("buildReportsPdfModel", () => {
  it("builds unified financial matrices from authoritative posFinancial", () => {
    const t = getPortalTranslations("en");
    const model = buildReportsPdfModel({
      meta: {
        businessName: "Demo GmbH",
        storeName: "Main",
        label: "30 Nov 2026",
        generatedAt: new Date("2026-11-30T14:00:00.000Z"),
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
            bucketStart: "1970-01-01T01:00:00.000Z",
            revenueMinor: 7000,
            ordersCount: 2,
            originalGrossMinor: 28000,
            refundedGrossMinor: 21000,
            adjustedGrossMinor: 7000,
            adjustedNetMinor: 5883,
            adjustedVatMinor: 1117,
            incompleteNetVat: false,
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
          bestSalesDay: null,
          bestSalesHour: "01:00",
          largestReceiptMinor: 14000,
          mostUsedPayment: "card",
          mostSoldProduct: "BURGER",
          currency: "TND",
        },
        posFinancial: samplePosFinancial(),
        productReporting: {
          rankingBasis: "adjusted_gross",
          products: [
            {
              productKey: "p_n7anuw9",
              sku: "p_n7anuw9",
              productName: "BURGER",
              identityKind: "sku",
              originalQuantity: 2,
              refundedQuantity: 2,
              adjustedQuantity: 0,
              originalGrossMinor: 14000,
              refundedGrossMinor: 14000,
              adjustedGrossMinor: 0,
              quantityAttributionComplete: true,
            },
            {
              productKey: "p_qmq3bcp",
              sku: "p_qmq3bcp",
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
          nameGroups: [],
          unattributedOriginalGrossMinor: 0,
          unattributedRefundedGrossMinor: 0,
          unattributedAdjustedGrossMinor: 0,
        },
      },
    });

    expect(model.financeAvailable).toBe(true);
    expect(model.paymentMatrix.body.find((row) => row[0] === "Total")?.[3]).toMatch(
      /7[,.]000/,
    );
    expect(model.taxMatrix.body[0]?.[3]).toMatch(/5[,.]883/);
    expect(model.periodBuckets.body[0]?.[0]).toBe("01:00");
    expect(model.periodBuckets.body[0]?.[1]).toBe("2");
    expect(model.productStats.body).toHaveLength(2);
    expect(model.productStats.body.map((row) => row[1]).sort()).toEqual([
      "p_n7anuw9",
      "p_qmq3bcp",
    ]);
  });

  it("keeps unavailable finance as dashes instead of inventing zeros", () => {
    const t = getPortalTranslations("en");
    const model = buildReportsPdfModel({
      meta: {
        businessName: "Demo GmbH",
        storeName: "Main",
        label: "Custom",
        generatedAt: new Date("2026-07-16T14:00:00.000Z"),
        timezone: "Europe/Berlin",
        currency: "TND",
        locale: "en-GB",
      },
      labels: buildReportsDocumentLabels(t),
      summary: {
        timezone: "Europe/Berlin",
        period: "custom",
        from: "2026-01-01",
        to: "2026-12-31",
        hasSalesData: true,
        mixedCurrency: true,
        financialCurrency: "TND",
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
        onlineRevenueCents: 0,
        liveOrdersCount: 2,
        onlineOrdersCount: 0,
        revenueSeries: [],
        salesByHour: [],
        paymentMethods: {
          cashMinor: 0,
          cardMinor: 0,
          voucherMinor: 0,
          otherMinor: 0,
          currency: "",
        },
        onlinePaymentSummary: {
          cashPaidCents: 0,
          cardPaidCents: 0,
          onlinePaidCents: 0,
          pendingCents: 0,
          currency: "",
        },
        topProducts: [],
        topEmployees: [],
        taxes: {
          netRevenueMinor: 0,
          vatMinor: 0,
          grossRevenueMinor: 0,
          fiscalReceiptsCount: 2,
          currency: "",
        },
        businessTrends: {
          bestSalesDay: null,
          bestSalesHour: null,
          largestReceiptMinor: 0,
          mostUsedPayment: "cash",
          mostSoldProduct: "Coffee",
          currency: "",
        },
      },
    });

    expect(model.financeAvailable).toBe(false);
    expect(model.financialSummary.every(([, value]) => value === "—")).toBe(true);
    expect(model.paymentMatrix.body).toEqual([]);
    expect(model.periodBuckets.body).toEqual([]);
  });

  it("maps hour-grain bestSalesDay values to Best sales hour, not Best sales day", () => {
    const t = getPortalTranslations("en");
    const model = buildReportsPdfModel({
      meta: {
        businessName: "Demo GmbH",
        storeName: "Main",
        label: "Yesterday",
        periodFrom: "2026-11-30",
        periodTo: "2026-11-30",
        generatedAt: new Date("2026-12-01T08:00:00.000Z"),
        timezone: "Europe/Berlin",
        currency: "TND",
        locale: "en-GB",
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
        revenueSeries: [],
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
          bestSalesHour: null,
          largestReceiptMinor: 14000,
          mostUsedPayment: "card",
          mostSoldProduct: "BURGER",
          currency: "TND",
        },
        posFinancial: samplePosFinancial(),
      },
    });

    expect(model.businessTrends.some(([k]) => k === "Best sales day")).toBe(false);
    expect(model.businessTrends.find(([k]) => k === "Best sales hour")?.[1]).toBe(
      "01:00",
    );
    expect(
      model.financialSummary.find(([k]) => k.includes("Online"))?.[1],
    ).not.toBe("—");
  });
});

describe("REPORTS.COUNT.1 period table order-count label", () => {
  it.each(["en", "de", "fr", "ar"] as const)("labels the count column as orders (%s)", (lang) => {
    const t = getPortalTranslations(lang);
    const labels = buildReportsDocumentLabels(t);
    expect(labels.periodOrders).toBe(t.reports.colOrders);
    expect(labels.periodOrders).not.toBe(t.dashboard.live.financeOriginalSales);
    expect(labels.periodOrders).not.toMatch(/POS/);
  });
});
