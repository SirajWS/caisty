import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  getCorrectionDocumentByEventId,
  listCorrectionDocumentsForReceipt,
} from "../correctionReceiptDocumentService.js";

/**
 * Live PostgreSQL verification for REFUND.3b.
 * Host vitest skips this file unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "3b100001-aaaa-4aa1-8a01-0000000003b1";
const CUST = "3b100002-aaaa-4aa1-8a01-0000000003b2";
const LIC = "3b100003-aaaa-4aa1-8a01-0000000003b3";
const DEV = "3b100004-aaaa-4aa1-8a01-0000000003b4";

const EVENT_K18 = "0384eba3-3aaf-441a-bed8-072256f7db6d";
const EVENT_K17 = "47e5787e-36d7-4e6b-835c-a828a6190cb7";
const EVENT_V2A = "e5854ff7-439a-4284-883f-675cc70ed620";
const EVENT_V2B = "73fc82bd-e5de-4dc8-b2e8-7b97a1eb88b1";

describe.skipIf(!LIVE)("REFUND.3b live PostgreSQL correction documents", () => {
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
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'REFUND.3b Isolated', 'refund3b-iso')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'R3B', 'r3b@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, 'CSTY-R3B', 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'R3B POS', 'pos', 'active', ${LIC})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'R3B Isolated', 'TND', 'TN')`;
  });

  afterAll(async () => {
    try {
      await cleanupIsolated();
    } finally {
      await sql?.end({ timeout: 4 });
    }
  });

  it("projects the four merchant confirmed refund events without writing financial records", async () => {
    const before = await merchantCounts();
    const [k18] = await sql<{ id: string }[]>`
      SELECT id FROM pos_receipts
      WHERE org_id = ${MERCHANT_ORG}::uuid AND receipt_number = 'R20261129-K18-0001'
    `;
    const [k17] = await sql<{ id: string }[]>`
      SELECT id FROM pos_receipts
      WHERE org_id = ${MERCHANT_ORG}::uuid AND receipt_number = 'R20261129-K17-0001'
    `;
    const [k17b] = await sql<{ id: string }[]>`
      SELECT id FROM pos_receipts
      WHERE org_id = ${MERCHANT_ORG}::uuid AND receipt_number = 'R20261129-K17-0002'
    `;
    expect(k18?.id && k17?.id && k17b?.id).toBeTruthy();

    const hist18 = await getCorrectionDocumentByEventId({
      orgId: MERCHANT_ORG,
      eventId: EVENT_K18,
      requestingDeviceId: (
        await sql<{ device_id: string }[]>`
          SELECT device_id FROM pos_receipts WHERE id = ${k18.id}::uuid
        `
      )[0].device_id,
    });
    const hist17 = await getCorrectionDocumentByEventId({
      orgId: MERCHANT_ORG,
      eventId: EVENT_K17,
      requestingDeviceId: (
        await sql<{ device_id: string }[]>`
          SELECT device_id FROM pos_receipts WHERE id = ${k17.id}::uuid
        `
      )[0].device_id,
    });
    const v2a = await getCorrectionDocumentByEventId({
      orgId: MERCHANT_ORG,
      eventId: EVENT_V2A,
      requestingDeviceId: (
        await sql<{ device_id: string }[]>`
          SELECT device_id FROM pos_receipts WHERE id = ${k17b.id}::uuid
        `
      )[0].device_id,
    });
    const v2b = await getCorrectionDocumentByEventId({
      orgId: MERCHANT_ORG,
      eventId: EVENT_V2B,
      requestingDeviceId: (
        await sql<{ device_id: string }[]>`
          SELECT device_id FROM pos_receipts WHERE id = ${k17b.id}::uuid
        `
      )[0].device_id,
    });

    expect(hist18.ok).toBe(true);
    if (hist18.ok) {
      expect(hist18.document.refundedGrossAmountCents).toBe(7000);
      expect(hist18.document.refundedNetAmountCents).toBe(5670);
      expect(hist18.document.refundedVatAmountCents).toBe(1330);
      expect(hist18.document.refundedQuantity).toBe(1);
      expect(hist18.document.refundReasonCode).toBe("customer_request");
      expect(hist18.document.legacyReconstructed).toBe(true);
      expect(hist18.document.correctionDocumentId).toBe(EVENT_K18);
    }

    expect(hist17.ok).toBe(true);
    if (hist17.ok) {
      expect(hist17.document.refundedGrossAmountCents).toBe(14000);
      expect(hist17.document.refundedNetAmountCents).toBe(11340);
      expect(hist17.document.refundedVatAmountCents).toBe(2660);
      expect(hist17.document.refundedQuantity).toBe(2);
      expect(hist17.document.refundReasonCode).toBe("wrong_item");
      expect(hist17.document.legacyReconstructed).toBe(true);
    }

    expect(v2a.ok && v2b.ok).toBe(true);
    if (v2a.ok && v2b.ok) {
      expect(v2a.document.refundedGrossAmountCents).toBe(7000);
      expect(v2a.document.refundedNetAmountCents).toBe(5882);
      expect(v2a.document.refundedVatAmountCents).toBe(1118);
      expect(v2a.document.refundedQuantity).toBe(1);
      expect(v2a.document.remainingGrossAmountCentsAsOfEvent).toBe(7000);
      expect(v2a.document.refundReasonCode).toBe("customer_request");
      expect(v2b.document.refundedGrossAmountCents).toBe(7000);
      expect(v2b.document.refundedNetAmountCents).toBe(5883);
      expect(v2b.document.refundedVatAmountCents).toBe(1117);
      expect(v2b.document.remainingGrossAmountCentsAsOfEvent).toBe(0);
      expect(v2b.document.refundReasonCode).toBe("wrong_item");
      const lineA = v2a.document.refundedLineAllocations[0]?.originalLineId;
      const lineB = v2b.document.refundedLineAllocations[0]?.originalLineId;
      expect(lineA).toBeTruthy();
      expect(lineA).toBe(lineB);
    }

    const after = await merchantCounts();
    expect(after).toEqual(before);

    const nov29 = (
      await sql<{
        receipts: number;
        v2: number;
        refunds: number;
        affected: number;
        gross: number;
        net: number;
        vat: number;
        refunded_gross: number;
        refunded_net: number;
        refunded_vat: number;
      }[]>`
        WITH sales AS (
          SELECT *
          FROM pos_receipts
          WHERE org_id = ${MERCHANT_ORG}::uuid
            AND sold_at >= '2026-11-28 23:00:00+00'
            AND sold_at < '2026-11-29 23:00:00+00'
            AND receipt_number LIKE 'R20261129-K%'
        )
        SELECT
          (SELECT count(*)::int FROM sales) AS receipts,
          (SELECT count(*)::int FROM sales WHERE financial_calculation_version = 2) AS v2,
          (
            SELECT count(*)::int
            FROM pos_receipt_events e
            JOIN sales s ON s.id = e.receipt_id
            WHERE e.event_type IN ('refund','partial_refund')
          ) AS refunds,
          (
            SELECT count(DISTINCT e.receipt_id)::int
            FROM pos_receipt_events e
            JOIN sales s ON s.id = e.receipt_id
            WHERE e.event_type IN ('refund','partial_refund')
          ) AS affected,
          (SELECT coalesce(sum(gross_cents),0)::int FROM sales) AS gross,
          (SELECT coalesce(sum(net_cents),0)::int FROM sales) AS net,
          (SELECT coalesce(sum(tax_cents),0)::int FROM sales) AS vat,
          (
            SELECT coalesce(sum((e.payload->>'amountCents')::int),0)::int
            FROM pos_receipt_events e
            JOIN sales s ON s.id = e.receipt_id
            WHERE e.event_type IN ('refund','partial_refund')
          ) AS refunded_gross,
          (
            SELECT coalesce(sum((e.payload->>'netCents')::int),0)::int
            FROM pos_receipt_events e
            JOIN sales s ON s.id = e.receipt_id
            WHERE e.event_type IN ('refund','partial_refund')
          ) AS refunded_net,
          (
            SELECT coalesce(sum((e.payload->>'taxCents')::int),0)::int
            FROM pos_receipt_events e
            JOIN sales s ON s.id = e.receipt_id
            WHERE e.event_type IN ('refund','partial_refund')
          ) AS refunded_vat
      `
    )[0];
    expect(nov29.receipts).toBe(6);
    expect(nov29.v2).toBe(4);
    expect(nov29.refunds).toBe(4);
    expect(nov29.affected).toBe(3);
    expect(nov29.gross).toBe(78600);
    expect(nov29.net).toBe(65680);
    expect(nov29.vat).toBe(12920);
    expect(nov29.refunded_gross).toBe(35000);
    expect(nov29.refunded_net).toBe(28775);
    expect(nov29.refunded_vat).toBe(6225);
    expect(nov29.gross - nov29.refunded_gross).toBe(43600);
    expect(nov29.net - nov29.refunded_net).toBe(36905);
    expect(nov29.vat - nov29.refunded_vat).toBe(6695);
  });

  it("paginates more than 32 isolated confirmed events without touching the merchant org", async () => {
    const receiptId = randomUUID();
    const localReceiptId = randomUUID();
    await sql`
      INSERT INTO pos_receipts (
        id, org_id, customer_id, device_id, local_receipt_id,
        receipt_number, sold_at, currency, net_cents, tax_cents, gross_cents,
        fiscal_status, status, financial_calculation_version
      ) VALUES (
        ${receiptId}::uuid, ${ORG}::uuid, ${CUST}::uuid, ${DEV}::uuid, ${localReceiptId},
        'R20261129-K99-0099', '2026-11-29T10:00:00Z', 'TND',
        3360, 640, 4000, 'none', 'partial_refund', 2
      )
    `;
    const payload = JSON.stringify({
      amountCents: 100,
      netCents: 84,
      taxCents: 16,
      financialStatus: "confirmed",
      reasonCode: "customer_request",
      financialCalculationVersion: 2,
    });
    for (let i = 0; i < 40; i += 1) {
      const eventId = randomUUID();
      const occurred = `2026-11-29T11:${String(i).padStart(2, "0")}:00.000Z`;
      await sql`
        INSERT INTO pos_receipt_events (
          org_id, customer_id, device_id, receipt_id, receipt_number, event_id,
          event_type, occurred_at, actor, payload, schema_version
        ) VALUES (
          ${ORG}::uuid, ${CUST}::uuid, ${DEV}::uuid, ${receiptId}::uuid,
          'R20261129-K99-0099', ${eventId}::uuid, 'partial_refund', ${occurred}::timestamptz,
          'portal:r3b', ${payload}::jsonb, 1
        )
      `;
    }

    const page = await listCorrectionDocumentsForReceipt({
      orgId: ORG,
      receiptId,
      requestingDeviceId: DEV,
      limit: 32,
      offset: 0,
    });
    expect(page.ok).toBe(true);
    if (page.ok) {
      expect(page.page.totalCount).toBe(40);
      expect(page.page.corrections).toHaveLength(32);
    }
    const rest = await listCorrectionDocumentsForReceipt({
      orgId: ORG,
      receiptId,
      requestingDeviceId: DEV,
      limit: 32,
      offset: 32,
    });
    expect(rest.ok).toBe(true);
    if (rest.ok) {
      expect(rest.page.corrections).toHaveLength(8);
    }

    const merchantAfter = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pos_receipts WHERE org_id = ${MERCHANT_ORG}::uuid
    `;
    expect(merchantAfter[0].n).toBeGreaterThan(0);
  });
});
