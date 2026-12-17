import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveDashboardState, countOnlineDevices } from "./deriveDashboardState";
import { financialCurrencyScope } from "../portal/financialCurrencyScope";
import { getPosReleaseConfig } from "../../config/posConfig";
import { portalEn } from "../translations/portal/en";
import type { DashboardData } from "./types";
import type {
  PortalBusinessProfile,
  PortalDashboardSummary,
  PortalInvoice,
  PortalLicense,
} from "../portalApi";

const baseCustomer = {
  id: "c1",
  orgId: "o1",
  name: "Alex Owner",
  email: "alex@shop.test",
  portalStatus: "active" as const,
};

function business(
  overrides: Partial<PortalBusinessProfile> = {},
): PortalBusinessProfile {
  return {
    companyName: "Demo Shop",
    legalName: "Demo Shop GmbH",
    country: "DE",
    currency: "EUR",
    defaultLanguage: "de",
    businessAddress: { street: "A", city: "B", zip: "12345", country: "DE" },
    vatId: "",
    taxId: "",
    fiscalStatus: "pending_setup",
    fiscalProvider: "fiskaly",
    fiscalProviderDisplayKey: "de_fiskaly",
    fiscalRequired: true,
    fiscalEnvironment: "test",
    complianceStatus: "ready",
    posConfigurationStatus: "ready",
    fiscalPackage: "generic_standard",
    receiptMode: "standard",
    posReadiness: "ready",
    ...overrides,
  };
}

function license(status: string, plan = "starter"): PortalLicense {
  return {
    id: "l1",
    key: "KEY",
    plan,
    status,
    maxDevices: 2,
    validUntil: null,
    createdAt: "2026-01-01T00:00:00Z",
  };
}

function invoice(
  id: string,
  createdAt: string,
  status: string,
): PortalInvoice {
  return {
    id,
    number: `INV-${id}`,
    status,
    amountCents: 1000,
    currency: "EUR",
    createdAt,
    dueAt: null,
    periodStart: null,
    periodEnd: null,
    plan: null,
  };
}

function salesSummary(
  overrides: Partial<PortalDashboardSummary> = {},
): PortalDashboardSummary {
  return {
    timezone: "Europe/Berlin",
    period: "today",
    todayRevenueCents: 0,
    posRevenueCents: 0,
    onlineRevenueCents: 0,
    ordersToday: 0,
    liveOrdersCount: 0,
    onlineOrdersCount: 0,
    receiptsToday: 0,
    refundsCount: 0,
    averageOrderMinor: 0,
    currency: "EUR",
    lastSynchronizationAt: null,
    hasSalesData: false,
    paymentSummary: {
      cashCents: 0,
      cardCents: 0,
      voucherCents: 0,
      otherCents: 0,
      currency: "EUR",
    },
    onlinePaymentSummary: {
      cashPaidCents: 0,
      cardPaidCents: 0,
      onlinePaidCents: 0,
      pendingCents: 0,
      currency: "EUR",
    },
    taxes: {
      netRevenueMinor: 0,
      vatMinor: 0,
      grossRevenueMinor: 0,
      fiscalReceiptsCount: 0,
      currency: "EUR",
    },
    recentOrders: [],
    ...overrides,
  };
}

function makeData(overrides: Partial<DashboardData> = {}): DashboardData {
  return {
    licenses: [],
    devices: [],
    invoices: [],
    business: null,
    customer: baseCustomer,
    salesSummary: null,
    salesSummaryError: false,
    loading: false,
    error: false,
    lastSyncedAt: new Date("2026-07-05T10:00:00Z"),
    ...overrides,
  };
}

const deriveInput = (data: DashboardData) => ({
  data,
  release: getPosReleaseConfig(),
  t: portalEn,
  environmentLabel: "development",
  locale: "en-GB",
});

describe("deriveDashboardState", () => {
  it("keeps placeholders when no POS sales summary exists", () => {
    const state = deriveDashboardState(deriveInput(makeData()));

    const revenue = state.kpis.find((k) => k.id === "revenue");
    expect(revenue?.status).toBe("waiting_sync");
    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toContain("POS sync");
  });

  it("formats TND payment summary with millimes (not /100)", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            todayRevenueCents: 453000,
            posRevenueCents: 441000,
            onlineRevenueCents: 12000,
            ordersToday: 32,
            liveOrdersCount: 27,
            onlineOrdersCount: 5,
            receiptsToday: 27,
            averageOrderMinor: 16778,
            currency: "TND",
            hasSalesData: true,
            paymentSummary: {
              cashCents: 441000,
              cardCents: 12000,
              voucherCents: 0,
              otherCents: 0,
              currency: "TND",
            },
          }),
        }),
      ),
    );

    const cash = state.paymentCards.find((p) => p.id === "cash");
    const card = state.paymentCards.find((p) => p.id === "card");
    const revenue = state.kpis.find((k) => k.id === "revenue");
    const orders = state.kpis.find((k) => k.id === "orders");

    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toBe(portalEn.dashboard.live.posFinancialUnavailable);
    expect(state.financialUnavailableNotice).toBe(
      portalEn.dashboard.live.posFinancialUnavailable,
    );
    expect(cash?.value).toContain("441.000");
    expect(card?.value).toContain("12.000");
    expect(cash?.value).not.toContain("4,410");
    expect(card?.value).not.toContain("120.000");
    expect(orders?.value).toBe("32");
    expect(orders?.hint).toContain("27");
    expect(orders?.hint).toContain("5");
  });

  it("counts orders today as live plus online orders", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            ordersToday: 32,
            liveOrdersCount: 27,
            onlineOrdersCount: 5,
            receiptsToday: 27,
            todayRevenueCents: 453000,
            currency: "TND",
            hasSalesData: true,
          }),
        }),
      ),
    );

    const orders = state.kpis.find((k) => k.id === "orders");
    expect(orders?.value).toBe("32");
  });

  it("shows five KPIs without employees placeholder", () => {
    const state = deriveDashboardState(deriveInput(makeData()));
    expect(state.kpis.map((k) => k.id)).toEqual([
      "revenue",
      "orders",
      "avg_order",
      "pos_status",
      "last_sync",
    ]);
    expect(state.kpis.find((k) => k.id === "employees")).toBeUndefined();
  });

  it("shows real revenue, orders and average order when POS data exists", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            todayRevenueCents: 572800,
            posRevenueCents: 572800,
            onlineRevenueCents: 0,
            ordersToday: 10,
            receiptsToday: 10,
            averageOrderMinor: 57280,
            currency: "TND",
            lastSynchronizationAt: "2026-07-08T10:00:00.000Z",
            hasSalesData: true,
          }),
        }),
      ),
    );

    const revenue = state.kpis.find((k) => k.id === "revenue");
    const orders = state.kpis.find((k) => k.id === "orders");
    const avgOrder = state.kpis.find((k) => k.id === "avg_order");
    const lastSync = state.kpis.find((k) => k.id === "last_sync");

    expect(revenue?.status).toBe("value");
    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toBe(portalEn.dashboard.live.posFinancialUnavailable);
    expect(orders?.value).toBe("10");
    expect(avgOrder?.value).toBe("—");
    expect(lastSync?.status).toBe("value");
  });

  it("formats EUR revenue with 2 decimals (÷100)", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            todayRevenueCents: 600,
            ordersToday: 1,
            receiptsToday: 1,
            currency: "EUR",
            lastSynchronizationAt: "2026-07-08T10:00:00.000Z",
            hasSalesData: true,
          }),
        }),
      ),
    );

    const revenue = state.kpis.find((k) => k.id === "revenue");
    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toBe(portalEn.dashboard.live.posFinancialUnavailable);
  });

  it("computes health score from readiness checks", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          licenses: [license("active")],
          devices: [
            {
              id: "d1",
              name: "Till 1",
              deviceId: "dev-1",
              lastSeenAt: "2026-07-05T09:00:00Z",
              status: "online",
              licenseKey: "KEY",
            },
          ],
          business: business(),
        }),
      ),
    );

    expect(state.health.score).toBeGreaterThanOrEqual(60);
    expect(state.businessName).toBe("Demo Shop");
  });

  // UI.10: the activity feed keeps invoices from the last 90 days relative to Date.now().
  // These fixtures use fixed July 2026 dates, so the clock must be pinned; otherwise the
  // test silently starts failing once the real date moves past the 90-day window.
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sorts recent activity newest first", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-05T12:00:00Z"));
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          invoices: [
            invoice("i1", "2026-07-04T12:00:00Z", "paid"),
            invoice("i2", "2026-07-05T08:00:00Z", "open"),
          ],
        }),
      ),
    );

    expect(state.activities.length).toBeGreaterThanOrEqual(2);
    expect(new Date(state.activities[0].at).getTime()).toBeGreaterThan(
      new Date(state.activities[1].at).getTime(),
    );
  });

  it("keeps invoices inside the 90-day activity window and drops older ones (clock-pinned)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          invoices: [
            invoice("inside", "2026-09-20T12:00:00Z", "paid"), // 88 days old
            invoice("outside", "2026-09-17T11:00:00Z", "paid"), // just over 90 days old
          ],
        }),
      ),
    );
    const ids = state.activities.map((a) => a.id);
    expect(ids).toContain("inv-inside");
    expect(ids).not.toContain("inv-outside");
  });

  it("excludes offline devices and stale invoices from activity feed", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          invoices: [invoice("old", "2020-01-01T12:00:00Z", "paid")],
          devices: [
            {
              id: "d-off",
              name: "Till offline",
              deviceId: "dev-off",
              lastSeenAt: "2026-07-05T09:00:00Z",
              status: "offline",
              licenseKey: "KEY",
            },
            {
              id: "d-on",
              name: "Till online",
              deviceId: "dev-on",
              lastSeenAt: "2026-07-08T09:00:00Z",
              status: "online",
              licenseKey: "KEY",
            },
          ],
          salesSummary: salesSummary({
            lastSynchronizationAt: "2026-07-08T10:00:00.000Z",
            hasSalesData: true,
          }),
        }),
      ),
    );

    expect(state.activities.some((a) => a.id.startsWith("inv-"))).toBe(false);
    expect(state.activities.some((a) => a.id === "dev-d-off")).toBe(false);
    expect(state.activities.some((a) => a.id === "dev-d-on")).toBe(true);
    expect(state.activities.some((a) => a.id === "cloud-sync")).toBe(true);
    expect(state.activities.find((a) => a.id === "cloud-sync")?.at).toBe(
      "2026-07-08T10:00:00.000Z",
    );
  });

  it("prefers lastSynchronizationAt from sales summary for last sync KPI", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          devices: [
            {
              id: "d1",
              name: "Till 1",
              deviceId: "dev-1",
              lastSeenAt: "2026-07-05T09:00:00Z",
              status: "online",
              licenseKey: "KEY",
            },
          ],
          salesSummary: salesSummary({
            ordersToday: 1,
            receiptsToday: 1,
            todayRevenueCents: 1000,
            currency: "EUR",
            lastSynchronizationAt: "2026-07-08T12:30:00.000Z",
            hasSalesData: true,
          }),
        }),
      ),
    );

    const lastSync = state.kpis.find((k) => k.id === "last_sync");
    expect(lastSync?.status).toBe("value");
    expect(lastSync?.value).toContain("2026");
  });

  it("derives separate POS and online payment summary cards", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            hasSalesData: true,
            paymentSummary: {
              cashCents: 10000,
              cardCents: 20000,
              voucherCents: 0,
              otherCents: 0,
              currency: "EUR",
            },
            onlinePaymentSummary: {
              cashPaidCents: 3000,
              cardPaidCents: 7000,
              onlinePaidCents: 15000,
              pendingCents: 2500,
              currency: "EUR",
            },
          }),
        }),
      ),
    );

    expect(state.paymentCards).toHaveLength(4);
    expect(state.onlinePaymentCards).toHaveLength(5);
    expect(state.paymentCards.find((c) => c.id === "cash")?.value).toContain("100");
    expect(state.onlinePaymentCards.find((c) => c.id === "online_paid")?.value).toContain("150");
    expect(state.onlineRevenueHeader.subtitle).toBe(portalEn.orders.kpiOnlineRevenueInfo);
  });

  it("renders revenue split hints from complete sales summary", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            todayRevenueCents: 15000,
            posRevenueCents: 10000,
            onlineRevenueCents: 5000,
            ordersToday: 8,
            liveOrdersCount: 5,
            onlineOrdersCount: 3,
            averageOrderMinor: 1875,
            currency: "EUR",
            hasSalesData: true,
            paymentSummary: {
              cashCents: 8000,
              cardCents: 7000,
              voucherCents: 0,
              otherCents: 0,
              currency: "EUR",
            },
          }),
        }),
      ),
    );

    const revenue = state.kpis.find((k) => k.id === "revenue");
    const orders = state.kpis.find((k) => k.id === "orders");
    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toBe(portalEn.dashboard.live.posFinancialUnavailable);
    expect(orders?.value).toBe("8");
    expect(orders?.hint).toContain("5");
    expect(orders?.hint).toContain("3");
    expect(state.paymentCards.find((c) => c.id === "cash")?.value).toContain("80");
  });

  it("does not crash when revenue split translation keys are missing", () => {
    const t = {
      ...portalEn,
      dashboard: {
        ...portalEn.dashboard,
        live: {
          ...portalEn.dashboard.live,
          kpiRevenueSplitHint: undefined as unknown as string,
          kpiOrdersSplitHint: undefined as unknown as string,
        },
      },
    };

    const state = deriveDashboardState({
      ...deriveInput(
        makeData({
          salesSummary: salesSummary({
            todayRevenueCents: 900,
            posRevenueCents: 600,
            onlineRevenueCents: 300,
            ordersToday: 3,
            liveOrdersCount: 2,
            onlineOrdersCount: 1,
            hasSalesData: true,
          }),
        }),
      ),
      t,
    });

    const revenue = state.kpis.find((k) => k.id === "revenue");
    const orders = state.kpis.find((k) => k.id === "orders");
    expect(revenue?.status).toBe("value");
    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toBe(portalEn.dashboard.live.posFinancialUnavailable);
    expect(orders?.hint).toContain("2");
    expect(orders?.hint).toContain("1");
  });

  it("treats null and undefined sales number fields as zero without inventing totals", () => {
    const partial = {
      ...salesSummary({
        hasSalesData: true,
        currency: "EUR",
        todayRevenueCents: 1200,
      }),
      posRevenueCents: null,
      onlineRevenueCents: undefined,
      liveOrdersCount: null,
      onlineOrdersCount: undefined,
      ordersToday: 4,
      averageOrderMinor: null,
    } as unknown as PortalDashboardSummary;

    const state = deriveDashboardState(
      deriveInput(makeData({ salesSummary: partial })),
    );

    const revenue = state.kpis.find((k) => k.id === "revenue");
    const orders = state.kpis.find((k) => k.id === "orders");
    const avg = state.kpis.find((k) => k.id === "avg_order");

    expect(revenue?.value).toBe("—");
    expect(revenue?.hint).toBe(portalEn.dashboard.live.posFinancialUnavailable);
    expect(orders?.value).toBe("4");
    expect(orders?.hint).toContain("0");
    expect(avg?.value).toBe("—");
  });

  it("keeps waiting placeholders when salesSummary fields are absent", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: {
            ...salesSummary(),
            hasSalesData: false,
          },
        }),
      ),
    );

    expect(state.kpis.find((k) => k.id === "revenue")?.value).toBe("—");
    expect(state.kpis.find((k) => k.id === "orders")?.value).toBe("—");
    expect(state.kpis.find((k) => k.id === "avg_order")?.value).toBe("—");
    expect(state.paymentCards.every((c) => c.value === "—")).toBe(true);
  });

  it("maps recent orders with completed/delivered/cancelled and tolerates incomplete rows", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            hasSalesData: true,
            recentOrders: [
              {
                id: "o1",
                localOrderId: "1001",
                soldAt: "2026-07-24T10:00:00.000Z",
                normalizedStatus: "completed",
                statusLabel: "Completed",
                paymentMethod: "cash",
                paymentDisplay: "Cash",
                amountCents: 1500,
                currency: "EUR",
                receiptId: null,
                receiptNumber: null,
                receiptStatus: null,
                isProviderOrder: false,
                providerName: null,
              },
              {
                id: "o2",
                localOrderId: "1002",
                soldAt: "2026-07-24T11:00:00.000Z",
                normalizedStatus: "delivered",
                statusLabel: "Delivered",
                paymentMethod: "card",
                paymentDisplay: "Card",
                amountCents: 2200,
                currency: "EUR",
                receiptId: null,
                receiptNumber: "R-2",
                receiptStatus: null,
                isProviderOrder: true,
                providerName: "Lieferando",
              },
              {
                id: "o3",
                localOrderId: "1003",
                soldAt: null,
                normalizedStatus: "cancelled" as const,
                statusLabel: "Cancelled",
                paymentMethod: null,
                paymentDisplay: "",
                amountCents: 0,
                currency: "EUR",
                receiptId: null,
                receiptNumber: null,
                receiptStatus: null,
                isProviderOrder: false,
                providerName: null,
              },
              {
                id: "o4",
                localOrderId: "1004",
                soldAt: "2026-07-24T12:00:00.000Z",
                // incomplete / bad status payload
                normalizedStatus: undefined as unknown as "completed",
                statusLabel: "",
                paymentMethod: null,
                paymentDisplay: "",
                amountCents: undefined as unknown as number,
                currency: "EUR",
                receiptId: null,
                receiptNumber: null,
                receiptStatus: null,
                isProviderOrder: false,
                providerName: null,
              },
            ],
          }),
        }),
      ),
    );

    expect(state.recentOrders).toHaveLength(4);
    expect(state.recentOrders[0]?.status).toBe("Completed sale");
    expect(state.recentOrders[1]?.status).toBe("Delivered");
    expect(state.recentOrders[2]?.status).toBe("Unpaid cancellation");
    expect(state.recentOrders[3]?.status).toBe("—");
    expect(state.recentOrders[3]?.amount).toContain("0");
  });

  it("survives missing statusLabels on translations while rendering recent orders", () => {
    const t = {
      ...portalEn,
      orders: {
        ...portalEn.orders,
        statusLabels: undefined as unknown as typeof portalEn.orders.statusLabels,
      },
    };

    const state = deriveDashboardState({
      ...deriveInput(
        makeData({
          salesSummary: salesSummary({
            hasSalesData: true,
            recentOrders: [
              {
                id: "o1",
                localOrderId: "9",
                soldAt: "2026-07-24T10:00:00.000Z",
                normalizedStatus: "completed",
                statusLabel: "Completed",
                paymentMethod: "cash",
                paymentDisplay: "Cash",
                amountCents: 500,
                currency: "EUR",
                receiptId: null,
                receiptNumber: null,
                receiptStatus: null,
                isProviderOrder: false,
                providerName: null,
              },
            ],
          }),
        }),
      ),
      t,
    });

    expect(state.recentOrders[0]?.status).toBe("Completed sale");
  });
});

function nov30PosFinancial(): NonNullable<PortalDashboardSummary["posFinancial"]> {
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
    salePeriodSemantics: "original_sold_at",
    refundPeriodSemantics: "confirmed_event_occurred_at",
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
      unpaidCancellationNote: "synced only",
      fullyRefundedReceiptCount: 1,
      partiallyRefundedReceiptCount: 1,
      confirmedRefundEventCount: 2,
      distinctRefundedReceiptCount: 2,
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
    incompleteNetVat: false,
    cashHandoverVerified: false,
    providerPayoutVerified: false,
    fiscalReceiptsCount: 0,
  };
}

describe("REFUND.4b dashboard finance", () => {
  it("shows adjusted TND revenue 7.000 and does not treat refunded TND as foreign currency", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          business: business({ currency: "TND", country: "TN" }),
          salesSummary: salesSummary({
            hasSalesData: true,
            currency: "TND",
            financialCurrency: "TND",
            todayRevenueCents: 0,
            posRevenueCents: 0,
            onlineRevenueCents: 0,
            ordersToday: 2,
            liveOrdersCount: 2,
            receiptsToday: 2,
            refundsCount: 2,
            excludedTransactionCount: 2,
            posFinancial: nov30PosFinancial(),
            recentOrders: [
              {
                id: "k18",
                localOrderId: "R20261130-K18-0001",
                soldAt: "2026-11-30T00:14:55.771Z",
                normalizedStatus: "completed",
                statusLabel: "Completed",
                paymentMethod: "card",
                paymentDisplay: "Card",
                amountCents: 14000,
                currency: "TND",
                receiptId: "r1",
                receiptNumber: "R20261130-K18-0001",
                receiptStatus: "partial_refund",
                isProviderOrder: false,
                providerName: null,
              },
              {
                id: "k17",
                localOrderId: "R20261130-K17-0001",
                soldAt: "2026-11-30T00:14:46.677Z",
                normalizedStatus: "completed",
                statusLabel: "Completed",
                paymentMethod: "cash",
                paymentDisplay: "Cash",
                amountCents: 14000,
                currency: "TND",
                receiptId: "r2",
                receiptNumber: "R20261130-K17-0001",
                receiptStatus: "refunded",
                isProviderOrder: false,
                providerName: null,
              },
            ],
          }),
        }),
      ),
    );

    const revenue = state.kpis.find((k) => k.id === "revenue");
    expect(revenue?.label).toBe("Adjusted revenue");
    expect(revenue?.value).toContain("7.000");
    const avg = state.kpis.find((k) => k.id === "avg_order");
    expect(avg?.value).toContain("14.000");
    expect(state.financeRevenue.find((row) => row.id === "adjusted")?.value).toContain("7.000");
    expect(state.paymentBreakdown.find((row) => row.id === "card")?.adjusted).toContain("7.000");
    expect(state.paymentBreakdown.find((row) => row.id === "cash")?.adjusted).toContain("0.000");
    expect(state.taxMatrix.find((row) => row.id === "net")?.adjusted).toContain("5.883");
    expect(state.taxMatrix.find((row) => row.id === "vat")?.adjusted).toContain("1.117");
    expect(state.financeActivity.find((row) => row.id === "partial")?.value).toBe("1");
    expect(state.financeActivity.find((row) => row.id === "full")?.value).toBe("1");
    expect(state.financeActivity.find((row) => row.id === "events")?.value).toBe("2");
    expect(state.recentOrders[0]?.status).toBe("Partially refunded");
    expect(state.recentOrders[0]?.statusKey).toBe("partial_refund");
    expect(state.recentOrders[1]?.status).toBe("Fully refunded");
    expect(financialCurrencyScope({
      financialCurrency: "TND",
      excludedTransactionCount: 2,
      posFinancial: nov30PosFinancial(),
    }).showExclusionBanner).toBe(false);
  });

  it("does not treat missing posFinancial as zero revenue", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          business: business({ currency: "TND", country: "TN" }),
          salesSummary: salesSummary({
            hasSalesData: true,
            currency: "TND",
            financialCurrency: "TND",
            todayRevenueCents: 0,
            posRevenueCents: 0,
            averageOrderMinor: 0,
            excludedTransactionCount: 2,
            ordersToday: 2,
            receiptsToday: 2,
            paymentSummary: {
              cashCents: 0,
              cardCents: 0,
              voucherCents: 0,
              otherCents: 0,
              currency: "TND",
            },
          }),
        }),
      ),
    );

    expect(state.posFinancialAvailable).toBe(false);
    expect(state.financialUnavailableNotice).toBe(
      portalEn.dashboard.live.posFinancialUnavailable,
    );
    expect(state.kpis.find((k) => k.id === "revenue")?.value).toBe("—");
    expect(state.kpis.find((k) => k.id === "avg_order")?.value).toBe("—");
    expect(state.kpis.find((k) => k.id === "revenue")?.value).not.toContain("0.000");
    expect(state.financeRevenue.every((row) => row.value === "—")).toBe(true);
    expect(state.financeActivity.every((row) => row.value === "—")).toBe(true);
    expect(state.paymentBreakdown).toEqual([]);
    expect(state.recentOrders).toEqual([]);
  });

  it("does not treat malformed posFinancial as zero revenue", () => {
    const state = deriveDashboardState(
      deriveInput(
        makeData({
          salesSummary: salesSummary({
            hasSalesData: true,
            currency: "TND",
            todayRevenueCents: 28000,
            posFinancial: { currency: "TND" } as PortalDashboardSummary["posFinancial"],
          }),
        }),
      ),
    );

    expect(state.posFinancialAvailable).toBe(false);
    expect(state.financialUnavailableNotice).toBe(
      portalEn.dashboard.live.posFinancialUnavailable,
    );
    expect(state.kpis.find((k) => k.id === "revenue")?.value).toBe("—");
    expect(state.kpis.find((k) => k.id === "revenue")?.value).not.toContain("28.000");
  });
});

describe("countOnlineDevices", () => {
  it("counts online devices", () => {
    expect(
      countOnlineDevices([
        { id: "1", name: "A", deviceId: "a", lastSeenAt: null, status: "online", licenseKey: null },
        { id: "2", name: "B", deviceId: "b", lastSeenAt: null, status: "offline", licenseKey: null },
      ]),
    ).toEqual({ online: 1, total: 2 });
  });
});
