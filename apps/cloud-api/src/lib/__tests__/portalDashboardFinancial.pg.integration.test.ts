import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadPosFinancialReportingForPeriod } from "../portalFinancialReportingLoad.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const MERCHANT_CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";
const OTHER_ORG = "4a100001-aaaa-4aa1-8a01-0000000004a1";

describe.skipIf(!LIVE)("REFUND.4b dashboard PostgreSQL financial load", () => {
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

  it("reconciles 29 and 30 November for the merchant organization", async () => {
    const [before] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;
    const nov29 = await loadPosFinancialReportingForPeriod({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-29", to: "2026-11-29" },
    });
    expect(nov29.original.receiptCount).toBe(6);
    expect(nov29.refunded.confirmedEventCount).toBe(4);
    expect(nov29.original.grossMinor).toBe(78600);
    expect(nov29.refunded.grossMinor).toBe(35000);
    expect(nov29.adjusted.grossMinor).toBe(43600);
    expect(nov29.adjusted.netMinor).toBe(36905);
    expect(nov29.adjusted.vatMinor).toBe(6695);
    expect(nov29.original.payments.cashMinor).toBe(36600);
    expect(nov29.refunded.payments.cardMinor).toBe(35000);
    expect(nov29.adjusted.payments.cardMinor).toBe(7000);
    expect(nov29.averageOriginalReceiptMinor).toBe(13100);
    expect(nov29.exclusions.foreignCurrency).toBe(0);

    const nov30 = await loadPosFinancialReportingForPeriod({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
    });
    expect(nov30.original.receiptCount).toBe(2);
    expect(nov30.refunded.confirmedEventCount).toBe(2);
    expect(nov30.original.grossMinor).toBe(28000);
    expect(nov30.refunded.grossMinor).toBe(21000);
    expect(nov30.adjusted.grossMinor).toBe(7000);
    expect(nov30.adjusted.netMinor).toBe(5883);
    expect(nov30.adjusted.vatMinor).toBe(1117);
    expect(nov30.adjusted.payments.cashMinor).toBe(0);
    expect(nov30.adjusted.payments.cardMinor).toBe(7000);
    expect(nov30.averageOriginalReceiptMinor).toBe(14000);
    expect(nov30.exclusions.foreignCurrency).toBe(0);
    expect(nov30.counts.fullyRefundedReceiptCount).toBe(1);
    expect(nov30.counts.partiallyRefundedReceiptCount).toBe(1);

    const isolated = await loadPosFinancialReportingForPeriod({
      orgId: OTHER_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
    });
    expect(isolated.original.grossMinor).toBe(0);
    expect(isolated.refunded.grossMinor).toBe(0);

    const [after] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;
    expect(after).toEqual(before);
  });
});
