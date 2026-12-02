import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadPosFinancialReportingBundle } from "../portalFinancialReportingLoad.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";
const MERCHANT_CUSTOMER = "1c1d934c-9eba-4ce6-99b5-ceac10ed00d3";

describe.skipIf(!LIVE)("REFUND.4c.4 POS daily report PostgreSQL finance", () => {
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

  it("keeps 29 November refunds out of 30 November daily totals", async () => {
    const [before] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;

    const nov30 = await loadPosFinancialReportingBundle({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-30", to: "2026-11-30" },
    });
    expect(nov30.finance.original.receiptCount).toBe(2);
    expect(nov30.finance.refunded.confirmedEventCount).toBe(2);
    expect(nov30.finance.original.grossMinor).toBe(28000);
    expect(nov30.finance.refunded.grossMinor).toBe(21000);
    expect(nov30.finance.adjusted.grossMinor).toBe(7000);
    expect(nov30.finance.refunded.grossMinor).not.toBe(35000);
    expect(nov30.finance.adjusted.payments.cashMinor).toBe(0);
    expect(nov30.finance.adjusted.payments.cardMinor).toBe(7000);

    const nov29 = await loadPosFinancialReportingBundle({
      orgId: MERCHANT_ORG,
      customerId: MERCHANT_CUSTOMER,
      period: { kind: "custom", period: "custom", from: "2026-11-29", to: "2026-11-29" },
    });
    expect(nov29.finance.original.receiptCount).toBe(6);
    expect(nov29.finance.refunded.confirmedEventCount).toBe(4);
    expect(nov29.finance.refunded.grossMinor).toBe(35000);
    expect(nov29.finance.adjusted.grossMinor).toBe(43600);

    const [after] = await sql<{ events: number }[]>`
      SELECT count(*)::int AS events FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid
    `;
    expect(after.events).toBe(before.events);
  });
});
