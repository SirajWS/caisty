import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fetchPortalReceiptsPage } from "../portalReceiptsPage.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const MERCHANT_CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";
const OTHER_ORG = "4a100001-aaaa-4aa1-8a01-0000000004a1";

describe.skipIf(!LIVE)("REFUND.4c.2 receipts PostgreSQL financial page", () => {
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

  it("reconciles today-range, yesterday-range and combined custom totals independently of pagination", async () => {
    const [before] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;

    const nov30 = await fetchPortalReceiptsPage({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
      limit: 1,
      page: 1,
    });
    expect(nov30.posFinancial?.original.receiptCount).toBe(2);
    expect(nov30.posFinancial?.refunded.confirmedEventCount).toBe(2);
    expect(nov30.posFinancial?.original.grossMinor).toBe(28000);
    expect(nov30.posFinancial?.refunded.grossMinor).toBe(21000);
    expect(nov30.posFinancial?.adjusted.grossMinor).toBe(7000);
    expect(nov30.posFinancial?.adjusted.netMinor).toBe(5883);
    expect(nov30.posFinancial?.adjusted.vatMinor).toBe(1117);
    expect(nov30.posFinancial?.adjusted.payments.cashMinor).toBe(0);
    expect(nov30.posFinancial?.adjusted.payments.cardMinor).toBe(7000);
    expect(nov30.posFinancial?.exclusions.foreignCurrency).toBe(0);
    expect(nov30.summary.excludedTransactionCount).toBe(0);
    expect(nov30.receipts).toHaveLength(1);
    expect(nov30.pagination.total).toBe(2);

    const nov30Page2 = await fetchPortalReceiptsPage({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
      limit: 1,
      page: 2,
    });
    expect(nov30Page2.posFinancial?.adjusted.grossMinor).toBe(7000);
    expect(nov30Page2.posFinancial?.original.grossMinor).toBe(
      nov30.posFinancial?.original.grossMinor,
    );
    const remaining = [...nov30.receipts, ...nov30Page2.receipts];
    const k18 = remaining.find((row) =>
      (row.receiptNumber ?? "").includes("K18"),
    );
    const k17 = remaining.find((row) =>
      (row.receiptNumber ?? "").includes("K17"),
    );
    expect(k18?.remainingAmountCents).toBe(7000);
    expect(k18?.refundedAmountCents).toBe(7000);
    expect(k18?.status).toBe("partial_refund");
    expect(k17?.remainingAmountCents).toBe(0);
    expect(k17?.refundedAmountCents).toBe(14000);
    expect(k17?.status).toBe("refunded");

    const nov29 = await fetchPortalReceiptsPage({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-29", to: "2026-11-29" },
    });
    expect(nov29.posFinancial?.original.receiptCount).toBe(6);
    expect(nov29.posFinancial?.refunded.confirmedEventCount).toBe(4);
    expect(nov29.posFinancial?.original.grossMinor).toBe(78600);
    expect(nov29.posFinancial?.refunded.grossMinor).toBe(35000);
    expect(nov29.posFinancial?.adjusted.grossMinor).toBe(43600);
    expect(nov29.posFinancial?.adjusted.netMinor).toBe(36905);
    expect(nov29.posFinancial?.adjusted.vatMinor).toBe(6695);
    expect(nov29.posFinancial?.adjusted.payments.cashMinor).toBe(36600);
    expect(nov29.posFinancial?.adjusted.payments.cardMinor).toBe(7000);

    const combined = await fetchPortalReceiptsPage({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-29", to: "2026-11-30" },
      status: "active",
      search: "K18",
    });
    expect(combined.posFinancial?.original.receiptCount).toBe(8);
    expect(combined.posFinancial?.refunded.confirmedEventCount).toBe(6);
    expect(combined.posFinancial?.original.grossMinor).toBe(106600);
    expect(combined.posFinancial?.refunded.grossMinor).toBe(56000);
    expect(combined.posFinancial?.adjusted.grossMinor).toBe(50600);
    expect(combined.posFinancial?.adjusted.netMinor).toBe(42788);
    expect(combined.posFinancial?.adjusted.vatMinor).toBe(7812);
    expect(combined.posFinancial?.adjusted.payments.cashMinor).toBe(36600);
    expect(combined.posFinancial?.adjusted.payments.cardMinor).toBe(14000);

    const isolated = await fetchPortalReceiptsPage({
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
