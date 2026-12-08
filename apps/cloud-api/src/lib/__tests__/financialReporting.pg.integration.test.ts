import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  aggregateFinancialReporting,
  groupProductsByDisplayName,
  mapPosRecordsToReportingInput,
} from "../financialReporting.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "4a100001-aaaa-4aa1-8a01-0000000004a1";
const CUST = "4a100002-aaaa-4aa1-8a01-0000000004a2";
const LIC = "4a100003-aaaa-4aa1-8a01-0000000004a3";
const DEV = "4a100004-aaaa-4aa1-8a01-0000000004a4";

const TZ = "Europe/Berlin";

type ReceiptRow = {
  id: string;
  org_id: string;
  device_id: string;
  local_receipt_id: string;
  local_order_id: string | null;
  sold_at: Date;
  gross_cents: number;
  net_cents: number;
  tax_cents: number;
  currency: string | null;
  status: string | null;
  financial_calculation_version: number | null;
};

describe.skipIf(!LIVE)("REFUND.4a live PostgreSQL financial reporting", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;

  async function merchantCounts() {
    const [row] = await sql<{
      receipts: number;
      events: number;
      payments: number;
      lines: number;
    }[]>`
      SELECT
        (SELECT count(*)::int FROM pos_receipts WHERE org_id = ${MERCHANT_ORG}::uuid) AS receipts,
        (SELECT count(*)::int FROM pos_receipt_events WHERE org_id = ${MERCHANT_ORG}::uuid) AS events,
        (SELECT count(*)::int FROM pos_sale_payments WHERE org_id = ${MERCHANT_ORG}::uuid) AS payments,
        (SELECT count(*)::int FROM pos_receipt_original_lines WHERE org_id = ${MERCHANT_ORG}::uuid) AS lines
    `;
    return row;
  }

  async function loadOrg(orgId: string) {
    const receipts = await sql<ReceiptRow[]>`
      SELECT id, org_id, device_id, local_receipt_id, local_order_id, sold_at,
             gross_cents, net_cents, tax_cents, currency, status, financial_calculation_version
      FROM pos_receipts
      WHERE org_id = ${orgId}::uuid
    `;
    const payments = await sql<{
      org_id: string;
      device_id: string;
      local_receipt_id: string | null;
      method: string | null;
      amount_cents: number;
      currency: string | null;
    }[]>`
      SELECT org_id, device_id, local_receipt_id, method, amount_cents, currency
      FROM pos_sale_payments
      WHERE org_id = ${orgId}::uuid
    `;
    const events = await sql<{
      event_id: string;
      org_id: string;
      receipt_id: string;
      event_type: string;
      occurred_at: Date;
      payload: Record<string, unknown>;
    }[]>`
      SELECT event_id, org_id, receipt_id, event_type, occurred_at, payload
      FROM pos_receipt_events
      WHERE org_id = ${orgId}::uuid
    `;
    const originalLines = await sql<{
      receipt_id: string;
      sku: string | null;
      original_line_id: string | null;
      line_index: number;
      product_name: string | null;
      quantity: string;
      final_gross_cents: number;
      net_cents: number;
      tax_cents: number;
    }[]>`
      SELECT receipt_id, sku, original_line_id, line_index, product_name, quantity::text,
             final_gross_cents, net_cents, tax_cents
      FROM pos_receipt_original_lines
      WHERE org_id = ${orgId}::uuid
    `;
    const orderLines = await sql<{
      org_id: string;
      device_id: string;
      local_order_id: string | null;
      sku: string | null;
      product_name: string | null;
      quantity: string;
      line_total_cents: number;
    }[]>`
      SELECT o.org_id, o.device_id, o.local_order_id, ol.sku, ol.product_name,
             ol.quantity::text, ol.line_total_cents
      FROM pos_order_lines ol
      INNER JOIN pos_orders o ON o.id = ol.order_id
      WHERE o.org_id = ${orgId}::uuid
    `;
    return mapPosRecordsToReportingInput({
      receipts: receipts.map((row) => ({
        id: row.id,
        orgId: row.org_id,
        deviceId: row.device_id,
        localReceiptId: row.local_receipt_id,
        localOrderId: row.local_order_id,
        soldAt: row.sold_at,
        grossCents: row.gross_cents,
        netCents: row.net_cents,
        taxCents: row.tax_cents,
        currency: row.currency,
        status: row.status,
        financialCalculationVersion: row.financial_calculation_version,
      })),
      payments: payments.map((row) => ({
        orgId: row.org_id,
        deviceId: row.device_id,
        localReceiptId: row.local_receipt_id,
        method: row.method,
        amountCents: row.amount_cents,
        currency: row.currency,
      })),
      events: events.map((row) => ({
        eventId: row.event_id,
        orgId: row.org_id,
        receiptId: row.receipt_id,
        eventType: row.event_type,
        occurredAt: row.occurred_at,
        payload: row.payload,
      })),
      originalLines: originalLines.map((row) => ({
        receiptId: row.receipt_id,
        sku: row.sku,
        originalLineId: row.original_line_id,
        lineIndex: row.line_index,
        productName: row.product_name,
        quantity: row.quantity,
        finalGrossCents: row.final_gross_cents,
        netCents: row.net_cents,
        taxCents: row.tax_cents,
      })),
      orderLines: orderLines.map((row) => ({
        orgId: row.org_id,
        deviceId: row.device_id,
        localOrderId: row.local_order_id,
        sku: row.sku,
        productName: row.product_name,
        quantity: row.quantity,
        lineTotalCents: row.line_total_cents,
      })),
    });
  }

  async function cleanupIsolated() {
    // RECEIPT.IMMUTABILITY.DB.1 (054): receipt events and original lines are append-only;
    // they are removed by the ON DELETE CASCADE of the pos_receipts delete below.
    await sql`DELETE FROM pos_sale_payments WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_order_lines WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_receipts WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_orders WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM devices WHERE id = ${DEV}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${LIC}`;
    await sql`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await sql`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    if (databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1")) {
      throw new Error("Live PostgreSQL verification must use Docker-internal DATABASE_URL");
    }
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    const ping = await sql<{ ok: number }[]>`select 1::int as ok`;
    if (ping[0]?.ok !== 1) throw new Error("PostgreSQL ping failed");
    if (ORG === MERCHANT_ORG) throw new Error("Refusing merchant org");
    await cleanupIsolated();
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'REFUND.4a Isolated', 'refund4a-iso')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'R4A', 'r4a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, 'CSTY-R4A', 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'R4A POS', 'pos', 'active', ${LIC})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'R4A Isolated', 'TND', 'TN')`;
  });

  afterAll(async () => {
    try {
      await cleanupIsolated();
    } finally {
      await sql?.end({ timeout: 4 });
    }
  });

  it("matches merchant 29 November, 30 November and combined totals without writing", async () => {
    const before = await merchantCounts();
    const mapped = await loadOrg(MERCHANT_ORG);

    const nov29 = aggregateFinancialReporting({
      ...mapped,
      period: { fromInclusive: "2026-11-29", toInclusive: "2026-11-29" },
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: MERCHANT_ORG,
    });
    expect(nov29.original.receiptCount).toBe(6);
    expect(nov29.original.version2ReceiptCount).toBe(4);
    expect(nov29.original.unversionedReceiptCount).toBe(2);
    expect(nov29.refunded.confirmedEventCount).toBe(4);
    expect(nov29.refunded.distinctReceiptCount).toBe(3);
    expect(nov29.counts.fullyRefundedReceiptCount).toBe(2);
    expect(nov29.counts.partiallyRefundedReceiptCount).toBe(1);
    expect(nov29.original.grossMinor).toBe(78600);
    expect(nov29.original.netMinor).toBe(65680);
    expect(nov29.original.vatMinor).toBe(12920);
    expect(nov29.refunded.grossMinor).toBe(35000);
    expect(nov29.refunded.netMinor).toBe(28775);
    expect(nov29.refunded.vatMinor).toBe(6225);
    expect(nov29.adjusted.grossMinor).toBe(43600);
    expect(nov29.adjusted.netMinor).toBe(36905);
    expect(nov29.adjusted.vatMinor).toBe(6695);
    expect(nov29.original.payments.cashMinor).toBe(36600);
    expect(nov29.original.payments.cardMinor).toBe(42000);
    expect(nov29.refunded.payments.cashMinor).toBe(0);
    expect(nov29.refunded.payments.cardMinor).toBe(35000);
    expect(nov29.adjusted.payments.cashMinor).toBe(36600);
    expect(nov29.adjusted.payments.cardMinor).toBe(7000);

    const burger29 = groupProductsByDisplayName(nov29.products).find(
      (row) => row.productName === "BURGER",
    );
    expect(burger29?.originalQuantityMilli).toBe(11000);
    expect(burger29?.refundedQuantityMilli).toBe(5000);
    expect(burger29?.adjustedGrossMinor).toBe(40600);
    expect(new Set(nov29.products.filter((row) => row.productName === "BURGER").map((row) => row.sku)).size).toBe(2);

    const nov30 = aggregateFinancialReporting({
      ...mapped,
      period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: MERCHANT_ORG,
    });
    expect(nov30.original.receiptCount).toBe(2);
    expect(nov30.refunded.confirmedEventCount).toBe(2);
    expect(nov30.original.grossMinor).toBe(28000);
    expect(nov30.refunded.grossMinor).toBe(21000);
    expect(nov30.adjusted.grossMinor).toBe(7000);
    expect(nov30.adjusted.payments.cashMinor).toBe(0);
    expect(nov30.adjusted.payments.cardMinor).toBe(7000);
    expect(nov30.refunded.payments.cashMinor).toBe(14000);
    expect(nov30.refunded.payments.cardMinor).toBe(7000);

    const combined = aggregateFinancialReporting({
      ...mapped,
      period: { fromInclusive: "2026-11-29", toInclusive: "2026-11-30" },
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: MERCHANT_ORG,
    });
    expect(combined.original.receiptCount).toBe(8);
    expect(combined.refunded.confirmedEventCount).toBe(6);
    expect(combined.original.grossMinor).toBe(106600);
    expect(combined.refunded.grossMinor).toBe(56000);
    expect(combined.adjusted.grossMinor).toBe(50600);
    expect(combined.adjusted.payments.cashMinor).toBe(36600);
    expect(combined.adjusted.payments.cardMinor).toBe(14000);

    const after = await merchantCounts();
    expect(after).toEqual(before);
  });

  it("does not count a pending isolated refund and keeps merchant rows unchanged", async () => {
    const before = await merchantCounts();
    const receiptId = randomUUID();
    const eventId = randomUUID();
    const soldAt = "2026-11-30T10:00:00.000Z";
    await sql`
      INSERT INTO pos_receipts (
        id, org_id, customer_id, device_id, local_receipt_id, net_cents, tax_cents, gross_cents,
        currency, sold_at, status, financial_calculation_version
      ) VALUES (
        ${receiptId}::uuid, ${ORG}::uuid, ${CUST}::uuid, ${DEV}::uuid, 'iso-1',
        11765, 2235, 14000, 'TND', ${soldAt}::timestamptz, 'active', 2
      )
    `;
    const payload = JSON.stringify({
      financialStatus: "pending",
      amountCents: 14000,
      taxCents: 2235,
      netCents: 11765,
      currency: "TND",
    });
    await sql`
      INSERT INTO pos_receipt_events (
        org_id, customer_id, device_id, receipt_id, event_id, event_type, occurred_at, payload
      ) VALUES (
        ${ORG}::uuid, ${CUST}::uuid, ${DEV}::uuid, ${receiptId}::uuid, ${eventId}::uuid,
        'refund', ${soldAt}::timestamptz, ${payload}::jsonb
      )
    `;
    const mapped = await loadOrg(ORG);
    const result = aggregateFinancialReporting({
      ...mapped,
      period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: ORG,
    });
    expect(result.original.grossMinor).toBe(14000);
    expect(result.refunded.grossMinor).toBe(0);
    expect(result.refunded.confirmedEventCount).toBe(0);

    const merchant = await loadOrg(MERCHANT_ORG);
    const merchantDay = aggregateFinancialReporting({
      ...merchant,
      period: { fromInclusive: "2026-11-30", toInclusive: "2026-11-30" },
      timeZone: TZ,
      activeCurrency: "TND",
      orgId: MERCHANT_ORG,
    });
    expect(merchantDay.original.grossMinor).toBe(28000);
    expect(await merchantCounts()).toEqual(before);
  });
});
