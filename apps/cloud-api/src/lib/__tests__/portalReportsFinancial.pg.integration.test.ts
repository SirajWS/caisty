import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fetchPortalReportsSummary } from "../portalReports.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const MERCHANT_CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";
const OTHER_ORG = "4a100001-aaaa-4aa1-8a01-0000000004a1";

describe.skipIf(!LIVE)("REFUND.4c.3 reports PostgreSQL financial summary", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    if (databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1")) {
      throw new Error("Live PostgreSQL verification must use Docker-internal DATABASE_URL");
    }
    sql = postgres(databaseUrl, { max: 2, connect_timeout: 8, onnotice: () => {} });
  });

  afterAll(async () => {
    await sql?.end({ timeout: 4 });
  });

  it("reconciles 29, 30 November and combined charts/products without writing", async () => {
    const [before] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;

    const nov30 = await fetchPortalReportsSummary({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
    });
    expect(nov30.posFinancial?.original.receiptCount).toBe(2);
    expect(nov30.posFinancial?.refunded.confirmedEventCount).toBe(2);
    expect(nov30.posFinancial?.original.grossMinor).toBe(28000);
    expect(nov30.posFinancial?.refunded.grossMinor).toBe(21000);
    expect(nov30.posFinancial?.adjusted.grossMinor).toBe(7000);
    expect(nov30.posFinancial?.averageOriginalReceiptMinor).toBe(14000);
    expect(nov30.posFinancial?.exclusions.foreignCurrency).toBe(0);
    expect(nov30.excludedTransactionCount).toBe(0);
    expect(nov30.overview.averageOrderMinor).toBe(14000);
    expect(nov30.taxes.grossRevenueMinor).toBe(7000);
    expect(nov30.taxes.netRevenueMinor).toBe(5883);
    expect(nov30.taxes.vatMinor).toBe(1117);
    expect(nov30.paymentMethods.cashMinor).toBe(0);
    expect(nov30.paymentMethods.cardMinor).toBe(7000);

    const chartSum = nov30.revenueSeries.reduce(
      (sum, point) => sum + (point.adjustedGrossMinor ?? point.revenueMinor),
      0,
    );
    expect(chartSum).toBe(7000);
    const burger = nov30.productReporting?.nameGroups.find(
      (row) => row.productName.toUpperCase() === "BURGER",
    );
    expect(burger?.originalQuantity).toBe(4);
    expect(burger?.refundedQuantity).toBe(3);
    expect(burger?.adjustedQuantity).toBe(1);
    expect(burger?.originalGrossMinor).toBe(28000);
    expect(burger?.refundedGrossMinor).toBe(21000);
    expect(burger?.adjustedGrossMinor).toBe(7000);
    expect(nov30.productReporting?.products.some((row) => row.sku)).toBe(true);

    const nov29 = await fetchPortalReportsSummary({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-29", to: "2026-11-29" },
    });
    expect(nov29.posFinancial?.original.receiptCount).toBe(6);
    expect(nov29.posFinancial?.refunded.confirmedEventCount).toBe(4);
    expect(nov29.posFinancial?.original.grossMinor).toBe(78600);
    expect(nov29.posFinancial?.refunded.grossMinor).toBe(35000);
    expect(nov29.posFinancial?.adjusted.grossMinor).toBe(43600);
    expect(nov29.posFinancial?.averageOriginalReceiptMinor).toBe(13100);
    expect(nov29.paymentMethods.cashMinor).toBe(36600);
    expect(nov29.paymentMethods.cardMinor).toBe(7000);
    const burger29 = nov29.productReporting?.nameGroups.find(
      (row) => row.productName.toUpperCase() === "BURGER",
    );
    expect(burger29?.originalQuantity).toBe(11);
    expect(burger29?.refundedQuantity).toBe(5);
    expect(burger29?.adjustedQuantity).toBe(6);
    expect(burger29?.adjustedGrossMinor).toBe(40600);
    const taxTest = nov29.productReporting?.nameGroups.find((row) =>
      row.productName.toUpperCase().includes("TAX TEST"),
    );
    expect(taxTest?.adjustedQuantity).toBe(1);
    expect(taxTest?.adjustedGrossMinor).toBe(3000);

    const combined = await fetchPortalReportsSummary({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-29", to: "2026-11-30" },
    });
    expect(combined.posFinancial?.original.receiptCount).toBe(8);
    expect(combined.posFinancial?.refunded.confirmedEventCount).toBe(6);
    expect(combined.posFinancial?.original.grossMinor).toBe(106600);
    expect(combined.posFinancial?.refunded.grossMinor).toBe(56000);
    expect(combined.posFinancial?.adjusted.grossMinor).toBe(50600);
    expect(combined.posFinancial?.adjusted.netMinor).toBe(42788);
    expect(combined.posFinancial?.adjusted.vatMinor).toBe(7812);
    expect(combined.posFinancial?.averageOriginalReceiptMinor).toBe(13325);
    expect(combined.paymentMethods.cashMinor).toBe(36600);
    expect(combined.paymentMethods.cardMinor).toBe(14000);
    const combinedChart = combined.revenueSeries.reduce(
      (sum, point) => sum + (point.adjustedGrossMinor ?? point.revenueMinor),
      0,
    );
    expect(combinedChart).toBe(50600);
    const burgerCombined = combined.productReporting?.nameGroups.find(
      (row) => row.productName.toUpperCase() === "BURGER",
    );
    expect(burgerCombined?.originalQuantity).toBe(15);
    expect(burgerCombined?.refundedQuantity).toBe(8);
    expect(burgerCombined?.adjustedQuantity).toBe(7);
    expect(burgerCombined?.adjustedGrossMinor).toBe(47600);
    const productSum =
      (combined.productReporting?.nameGroups.reduce(
        (sum, row) => sum + row.adjustedGrossMinor,
        0,
      ) ?? 0) + (combined.productReporting?.unattributedAdjustedGrossMinor ?? 0);
    expect(productSum).toBe(50600);

    const isolated = await fetchPortalReportsSummary({
      orgId: OTHER_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
    });
    expect(isolated.posFinancial?.original.grossMinor).toBe(0);
    expect(isolated.posFinancial?.refunded.grossMinor).toBe(0);

    const [after] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;
    expect(after).toEqual(before);
  });
});
