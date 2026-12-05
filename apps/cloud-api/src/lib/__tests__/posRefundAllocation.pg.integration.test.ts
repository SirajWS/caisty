import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PosSyncService } from "../../posSync/PosSyncService.js";
import {
  executeAdminAmountRefund,
  executePosLineRefund,
  getPosRefundable,
} from "../posRefundService.js";
import {
  prepareAuthoritativeLineRefund,
  remainingAuthoritativeRefundable,
} from "../posRefundCalc.js";

/**
 * Live PostgreSQL verification for TAX.1d.2.
 *
 * Host vitest does not set CAISTY_PG_INTEGRATION, so these cases stay skipped
 * there (localhost:5432 is unpublished). Verification must run inside the
 * Cloud API container with CAISTY_PG_INTEGRATION=1 so DATABASE_URL uses the
 * internal Docker hostname. A skipped run of this describe is not verification.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG_A = "1d2a0001-2a01-4a01-8a01-0000000000a1";
const ORG_B = "1d2b0001-2b01-4b01-8b01-0000000000b1";
const CUST_A = "1d2a0002-2a01-4a01-8a01-0000000000a2";
const CUST_B = "1d2b0002-2b01-4b01-8b01-0000000000b2";
const LIC_A = "1d2a0003-2a01-4a01-8a01-0000000000a3";
const LIC_B = "1d2b0003-2b01-4b01-8b01-0000000000b3";
const DEV_A1 = "1d2a0004-2a01-4a01-8a01-0000000000a4";
const DEV_A2 = "1d2a0005-2a01-4a01-8a01-0000000000a5";
const DEV_B = "1d2b0004-2b01-4b01-8b01-0000000000b4";

const originalLine = {
  lineIndex: 0,
  originalLineId: "line-a",
  productName: "TAX1D2V Item",
  sku: "TND-V2",
  quantity: 2,
  unitPriceCents: 7000,
  preDiscountGrossCents: 14000,
  itemDiscountCents: 0,
  cartDiscountCents: 0,
  finalGrossCents: 14000,
  taxCents: 2235,
  netCents: 11765,
  taxRateBps: 1900,
};

type MerchantSnap = {
  k18: string;
  k17: string;
  nov28: string;
  nov27: string;
  merchantHash: string;
};

describe("stored refund allocation (always)", () => {
  it("keeps leftover VAT 1117 after the first qty-1 slice", () => {
    const remaining = remainingAuthoritativeRefundable({
      originalGrossCents: 14000,
      originalTaxCents: 2235,
      originalNetCents: 11765,
      lines: [
        {
          originalLineId: "line-a",
          lineIndex: 0,
          productName: "Item",
          sku: "SKU",
          originalQty: 2,
          unitPriceCents: 7000,
          preDiscountGrossCents: 14000,
          itemDiscountCents: 0,
          cartDiscountCents: 0,
          finalGrossCents: 14000,
          taxCents: 2235,
          netCents: 11765,
          taxRateBps: 1900,
        },
      ],
      previous: [],
    });
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const first = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok && first.taxCents).toBe(1118);
  });
});

describe.skipIf(!LIVE)("TAX.1d.2 live PostgreSQL", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  let beforeMerchant: MerchantSnap;
  const sync = new PosSyncService();
  const authA = {
    orgId: ORG_A,
    customerId: CUST_A,
    deviceId: DEV_A1,
    licenseId: LIC_A,
  };
  const grantA1 = {
    typ: "pos_refund_grant" as const,
    scope: "refund.execute" as const,
    customerId: CUST_A,
    orgId: ORG_A,
    deviceId: DEV_A1,
  };
  const grantA2 = { ...grantA1, deviceId: DEV_A2 };

  async function merchantSnap(): Promise<MerchantSnap> {
    const k18 = (
      await sql<{ row: string }[]>`
        SELECT r.receipt_number||'|'||r.status||'|'||r.gross_cents||'|'||r.net_cents||'|'||r.tax_cents||'|'||coalesce(r.financial_calculation_version::text,'')||'|'||
          (SELECT count(*) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))||'|'||
          (SELECT coalesce(sum((e.payload->>'amountCents')::int),0) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))
          AS row
        FROM pos_receipts r WHERE r.receipt_number = 'R20261129-K18-0001'
      `
    )[0]?.row;
    const k17 = (
      await sql<{ row: string }[]>`
        SELECT r.receipt_number||'|'||r.status||'|'||r.gross_cents||'|'||r.net_cents||'|'||r.tax_cents||'|'||coalesce(r.financial_calculation_version::text,'')||'|'||
          (SELECT count(*) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))||'|'||
          (SELECT coalesce(sum((e.payload->>'amountCents')::int),0) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))
          AS row
        FROM pos_receipts r WHERE r.receipt_number = 'R20261129-K17-0001'
      `
    )[0]?.row;
    const nov28 = (
      await sql<{ row: string }[]>`
        SELECT count(*)::text||'|'||coalesce(sum(gross_cents),0)::text FROM pos_receipts
        WHERE sold_at >= '2026-11-28' AND sold_at < '2026-11-29' AND receipt_number LIKE 'R20261128-K%'
      `
    )[0]?.row;
    const nov27 = (
      await sql<{ row: string }[]>`
        SELECT string_agg(r.receipt_number||':'||r.status||':'||
          (SELECT count(*) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))::text
          , ',' ORDER BY r.receipt_number)
        FROM pos_receipts r
        WHERE r.sold_at >= '2026-11-27' AND r.sold_at < '2026-11-28' AND r.receipt_number LIKE 'R20261127-K%'
      `
    )[0]?.row;
    const merchantHash = (
      await sql<{ row: string }[]>`
        SELECT md5(coalesce(string_agg(id::text||status||gross_cents||net_cents||tax_cents||updated_at::text, ',' ORDER BY id), '')) AS row
        FROM pos_receipts WHERE org_id = ${MERCHANT_ORG}::uuid
      `
    )[0]?.row;
    return {
      k18: k18 || "",
      k17: k17 || "",
      nov28: nov28 || "",
      nov27: String(nov27 || ""),
      merchantHash: merchantHash || "",
    };
  }

  async function cleanupIsolated() {
    await sql`DELETE FROM pos_receipt_events WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_receipt_original_lines WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_sale_payments WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_order_lines WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_receipts WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_orders WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_sync_events WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM pos_sync_batches WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM idempotency_keys WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM devices WHERE id IN (${DEV_A1}::uuid, ${DEV_A2}::uuid, ${DEV_B}::uuid)`;
    await sql`DELETE FROM licenses WHERE id IN (${LIC_A}, ${LIC_B})`;
    await sql`DELETE FROM business_profiles WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await sql`DELETE FROM customers WHERE id IN (${CUST_A}::uuid, ${CUST_B}::uuid)`;
    await sql`DELETE FROM orgs WHERE id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
  }

  async function ingestV2(input: {
    deviceId: string;
    orgId: string;
    customerId: string;
    licenseId: string;
    localSuffix: string;
    currency?: string;
    qty?: number;
    unitPriceCents?: number;
    grossCents?: number;
    taxCents?: number;
    netCents?: number;
    taxRateBps?: number;
    originalLines?: typeof originalLine[];
    financialCalculationVersion?: 1 | 2;
    omitOriginalLines?: boolean;
    method?: string;
    itemDiscountCents?: number;
    cartDiscountCents?: number;
  }) {
    const stamp = `${Date.now()}-${input.localSuffix}`;
    const localOrderId = `tax1d2v-order-${stamp}`;
    const localReceiptId = `tax1d2v-rcpt-${stamp}`;
    const soldAt = new Date().toISOString();
    const qty = input.qty ?? 2;
    const grossCents = input.grossCents ?? 14000;
    const taxCents = input.taxCents ?? 2235;
    const netCents = input.netCents ?? 11765;
    const unitPriceCents = input.unitPriceCents ?? 7000;
    const taxRateBps = input.taxRateBps ?? 1900;
    const currency = input.currency ?? "TND";
    const lines = input.originalLines ?? [
      {
        ...originalLine,
        quantity: qty,
        unitPriceCents,
        preDiscountGrossCents: grossCents + (input.itemDiscountCents ?? 0) + (input.cartDiscountCents ?? 0),
        itemDiscountCents: input.itemDiscountCents ?? 0,
        cartDiscountCents: input.cartDiscountCents ?? 0,
        finalGrossCents: grossCents,
        taxCents,
        netCents,
        taxRateBps,
      },
    ];
    const receiptPayload: Record<string, unknown> = {
      localReceiptId,
      localOrderId,
      netCents,
      taxCents,
      grossCents,
      currency,
      soldAt,
      fiscalStatus: "pending",
    };
    if (input.financialCalculationVersion != null) {
      receiptPayload.financialCalculationVersion = input.financialCalculationVersion;
    }
    if (!input.omitOriginalLines) receiptPayload.originalLines = lines;

    const result = await sync.processBatch(
      {
        batch: { batchId: randomUUID() },
        events: [
          {
            eventId: randomUUID(),
            type: "order",
            payload: {
              localOrderId,
              status: "closed",
              totalCents: grossCents,
              currency,
              soldAt,
              lines: lines.map((line) => ({
                lineIndex: line.lineIndex,
                productName: line.productName,
                sku: line.sku,
                quantity: line.quantity,
                unitPriceCents: line.unitPriceCents,
                lineTotalCents: line.preDiscountGrossCents,
                taxRateBps: line.taxRateBps,
              })),
            },
          },
          {
            eventId: randomUUID(),
            type: "receipt",
            payload: receiptPayload as never,
          },
          {
            eventId: randomUUID(),
            type: "payment",
            payload: {
              localPaymentId: `tax1d2v-pay-${stamp}`,
              localOrderId,
              localReceiptId,
              method: input.method ?? "card",
              amountCents: grossCents,
              currency,
              paidAt: soldAt,
            },
          },
        ],
      },
      {
        orgId: input.orgId,
        customerId: input.customerId,
        deviceId: input.deviceId,
        licenseId: input.licenseId,
      },
    );
    const [receipt] = await sql<{ id: string }[]>`
      SELECT id FROM pos_receipts
      WHERE org_id = ${input.orgId}::uuid AND local_receipt_id = ${localReceiptId}
      LIMIT 1
    `;
    return { result, localReceiptId, localOrderId, receiptId: receipt?.id ?? null };
  }

  function posRefund(
    receiptId: string,
    lines: Array<{ lineIndex: number; qty: number }>,
    extra: {
      deviceId?: string;
      grant?: typeof grantA1;
      idempotencyKey?: string;
      permissions?: string[];
    } = {},
  ) {
    return executePosLineRefund({
      orgId: extra.grant?.orgId ?? ORG_A,
      deviceId: extra.deviceId ?? DEV_A1,
      receiptId,
      idempotencyKey: extra.idempotencyKey ?? randomUUID(),
      reasonCode: "customer_request",
      refundPaymentMethod: "card",
      lines,
      grant: extra.grant ?? grantA1,
      employee: {
        employeeId: "emp-pg",
        permissions: extra.permissions ?? ["refunds.partial", "refunds.full"],
      },
    });
  }

  async function refundState(receiptId: string) {
    const events = await sql<{ amount: number; perm: string; type: string }[]>`
      SELECT (payload->>'amountCents')::int AS amount, payload->>'refundPermission' AS perm, event_type AS type
      FROM pos_receipt_events WHERE receipt_id = ${receiptId}::uuid AND event_type IN ('refund','partial_refund')
      ORDER BY occurred_at
    `;
    const [receipt] = await sql<{ status: string }[]>`SELECT status FROM pos_receipts WHERE id = ${receiptId}::uuid`;
    return { events, status: receipt.status };
  }

  it("REFUND.POLICY.1: a partial-only employee cannot refund the remaining balance", async () => {
    const sale = await ingestV2({ ...authA, localSuffix: "policy-seq", financialCalculationVersion: 2 });
    const partialOnly = ["refunds.partial"];
    const first = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { permissions: partialOnly });
    expect(first.ok).toBe(true);
    const second = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { permissions: partialOnly });
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.code).toBe("PERMISSION_DENIED");
      expect(second.statusCode).toBe(403);
    }
    const afterDenied = await refundState(sale.receiptId!);
    expect(afterDenied.events).toEqual([{ amount: 7000, perm: "refunds.partial", type: "partial_refund" }]);
    expect(afterDenied.status).toBe("partial_refund");

    const rest = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { permissions: ["refunds.full"] });
    expect(rest.ok).toBe(true);
    const done = await refundState(sale.receiptId!);
    expect(done.events.map((e) => [e.amount, e.perm, e.type])).toEqual([
      [7000, "refunds.partial", "partial_refund"],
      [7000, "refunds.full", "refund"],
    ]);
    expect(done.status).toBe("refunded");
  });

  it("REFUND.POLICY.1: concurrent partial refunds by a partial-only employee never exhaust the receipt", async () => {
    const sale = await ingestV2({ ...authA, localSuffix: "policy-conc", financialCalculationVersion: 2 });
    const partialOnly = ["refunds.partial"];
    const results = await Promise.all([
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { permissions: partialOnly }),
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { deviceId: DEV_A2, grant: grantA2, permissions: partialOnly }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const denied = results.find((r) => !r.ok);
    expect(denied && !denied.ok ? denied.code : null).toBe("PERMISSION_DENIED");
    const state = await refundState(sale.receiptId!);
    expect(state.events).toEqual([{ amount: 7000, perm: "refunds.partial", type: "partial_refund" }]);
    expect(state.status).toBe("partial_refund");
  });

  it("REFUND.POLICY.1: a manual quantity covering the whole receipt needs refunds.full", async () => {
    const sale = await ingestV2({ ...authA, localSuffix: "policy-manual", financialCalculationVersion: 2 });
    const denied = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 2 }], { permissions: ["refunds.partial"] });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("PERMISSION_DENIED");
    const state = await refundState(sale.receiptId!);
    expect(state.events).toHaveLength(0);
    expect(state.status).toBe("active");
  });

  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    }
    if (databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1")) {
      throw new Error(
        "Live PostgreSQL verification must use the Docker-internal DATABASE_URL, not localhost:5432",
      );
    }
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    const ping = await sql<{ ok: number }[]>`select 1::int as ok`;
    if (ping[0]?.ok !== 1) throw new Error("PostgreSQL ping failed");
    if (ORG_A === MERCHANT_ORG || ORG_B === MERCHANT_ORG) {
      throw new Error("Refusing merchant org");
    }
    const versionCol = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_name='pos_receipts' AND column_name='financial_calculation_version'
    `;
    const originalTable = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_name='pos_receipt_original_lines'
    `;
    if (versionCol[0]?.n !== 1 || originalTable[0]?.n !== 1) {
      throw new Error("Migrations 041/042 are not present in live PostgreSQL");
    }
    beforeMerchant = await merchantSnap();
    await cleanupIsolated();
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG_A}::uuid, 'TAX.1d.2.V Isolated A', 'tax1d2v-a'), (${ORG_B}::uuid, 'TAX.1d.2.V Isolated B', 'tax1d2v-b')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST_A}::uuid, ${ORG_A}::uuid, 'TAX1D2V A', 'tax1d2v.a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb),
             (${CUST_B}::uuid, ${ORG_B}::uuid, 'TAX1D2V B', 'tax1d2v.b@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC_A}, ${ORG_A}, ${CUST_A}, 'CSTY-TAX1D2V-A', 'pro', 4, 'active'),
             (${LIC_B}, ${ORG_B}, ${CUST_B}, 'CSTY-TAX1D2V-B', 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV_A1}::uuid, ${ORG_A}::uuid, ${CUST_A}::uuid, 'TAX1D2V R1', 'pos', 'active', ${LIC_A}),
             (${DEV_A2}::uuid, ${ORG_A}::uuid, ${CUST_A}::uuid, 'TAX1D2V R2', 'pos', 'active', ${LIC_A}),
             (${DEV_B}::uuid, ${ORG_B}::uuid, ${CUST_B}::uuid, 'TAX1D2V Other', 'pos', 'active', ${LIC_B})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG_A}::uuid, 'TAX1D2V Isolated', 'TND', 'TN'),
             (${ORG_B}::uuid, 'TAX1D2V Other', 'TND', 'TN')`;
  }, 60_000);

  afterAll(async () => {
    if (!sql) return;
    try {
      const afterMerchant = await merchantSnap();
      expect(afterMerchant).toEqual(beforeMerchant);
      await cleanupIsolated();
    } finally {
      await sql.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("persists a version 2 receipt and original lines atomically", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "persist",
      financialCalculationVersion: 2,
    });
    expect(sale.result.failed).toEqual([]);
    expect(sale.receiptId).toBeTruthy();
    const [receipt] = await sql<
      { gross_cents: number; tax_cents: number; net_cents: number; financial_calculation_version: number | null; currency: string }[]
    >`SELECT gross_cents, tax_cents, net_cents, financial_calculation_version, currency FROM pos_receipts WHERE id = ${sale.receiptId}::uuid`;
    expect(receipt).toMatchObject({
      gross_cents: 14000,
      tax_cents: 2235,
      net_cents: 11765,
      financial_calculation_version: 2,
      currency: "TND",
    });
    const lines = await sql<{ final_gross_cents: number; tax_cents: number; net_cents: number; quantity: string }[]>`
      SELECT final_gross_cents, tax_cents, net_cents, quantity::text FROM pos_receipt_original_lines WHERE receipt_id = ${sale.receiptId}::uuid
    `;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      final_gross_cents: 14000,
      tax_cents: 2235,
      net_cents: 11765,
    });
    const identity = sale.result.receiptIdentities?.find(
      (row: { localReceiptId: string }) => row.localReceiptId === sale.localReceiptId,
    );
    expect(identity?.cloudReceiptId).toBe(sale.receiptId);

    const replay = await ingestV2({
      ...authA,
      localSuffix: "unused",
    });
    void replay;
    const sameLocal = await sync.processBatch(
      {
        batch: { batchId: randomUUID() },
        events: [
          {
            eventId: randomUUID(),
            type: "receipt",
            payload: {
              localReceiptId: sale.localReceiptId,
              localOrderId: sale.localOrderId,
              netCents: 11765,
              taxCents: 2235,
              grossCents: 14000,
              currency: "TND",
              soldAt: new Date().toISOString(),
              financialCalculationVersion: 2,
              originalLines: [originalLine],
            },
          },
        ],
      },
      authA,
    );
    expect(sameLocal.failed).toEqual([]);
    const conflict = await sync.processBatch(
      {
        batch: { batchId: randomUUID() },
        events: [
          {
            eventId: randomUUID(),
            type: "receipt",
            payload: {
              localReceiptId: sale.localReceiptId,
              localOrderId: sale.localOrderId,
              netCents: 11765,
              taxCents: 2235,
              grossCents: 14000,
              currency: "TND",
              soldAt: new Date().toISOString(),
              financialCalculationVersion: 2,
              originalLines: [{ ...originalLine, originalLineId: "line-conflict" }],
            },
          },
        ],
      },
      authA,
    );
    expect(conflict.failed.some((row) => row.code === "financial_conflict")).toBe(true);
    const lineCount = Number(
      (await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM pos_receipt_original_lines WHERE receipt_id = ${sale.receiptId}::uuid`)[0]?.n,
    );
    expect(lineCount).toBe(1);
  });

  it("does not persist a partial version 2 receipt without original lines", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "incomplete",
      financialCalculationVersion: 2,
      omitOriginalLines: true,
    });
    expect(sale.receiptId).toBeNull();
    expect(sale.result.failed.length).toBeGreaterThan(0);
  });

  it("allocates sequential qty-1 refunds as 1118 then leftover 1117", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "seq",
      financialCalculationVersion: 2,
    });
    const first = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.amountCents).toBe(7000);
    expect(first.data.taxCents).toBe(1118);
    expect(first.data.netCents).toBe(5882);
    expect(first.data.receiptStatus).toBe("partial_refund");

    const remaining = await getPosRefundable({
      orgId: ORG_A,
      deviceId: DEV_A1,
      receiptId: sale.receiptId!,
    });
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    expect(remaining.data.remainingAmountCents).toBe(7000);
    expect(remaining.data.remainingTaxCents).toBe(1117);
    expect(remaining.data.remainingNetCents).toBe(5883);

    const second = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.amountCents).toBe(7000);
    expect(second.data.taxCents).toBe(1117);
    expect(second.data.netCents).toBe(5883);
    expect(second.data.receiptStatus).toBe("refunded");

    const events = await sql<{ amount: number; tax: number; net: number }[]>`
      SELECT (payload->>'amountCents')::int AS amount, (payload->>'taxCents')::int AS tax, (payload->>'netCents')::int AS net
      FROM pos_receipt_events
      WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')
      ORDER BY occurred_at
    `;
    expect(events).toHaveLength(2);
    expect(events.reduce((s, row) => s + row.amount, 0)).toBe(14000);
    expect(events.reduce((s, row) => s + row.tax, 0)).toBe(2235);
    expect(events.reduce((s, row) => s + row.net, 0)).toBe(11765);

    const third = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(third.ok).toBe(false);
    const [frozen] = await sql<{ gross_cents: number; tax_cents: number; net_cents: number }[]>`
      SELECT gross_cents, tax_cents, net_cents FROM pos_receipts WHERE id = ${sale.receiptId}::uuid
    `;
    expect(frozen).toMatchObject({ gross_cents: 14000, tax_cents: 2235, net_cents: 11765 });
    const [oline] = await sql<{ final_gross_cents: number; tax_cents: number }[]>`
      SELECT final_gross_cents, tax_cents FROM pos_receipt_original_lines WHERE receipt_id = ${sale.receiptId}::uuid
    `;
    expect(oline).toMatchObject({ final_gross_cents: 14000, tax_cents: 2235 });
  });

  it("replays the same idempotency key and rejects a conflicting payload", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "idem",
      financialCalculationVersion: 2,
    });
    const key = randomUUID();
    const first = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { idempotencyKey: key });
    const replay = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { idempotencyKey: key });
    expect(first.ok && replay.ok && replay.replayed).toBe(true);
    const conflict = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 2 }], { idempotencyKey: key });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe("idempotency_conflict");
    const n = Number(
      (await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')`)[0]?.n,
    );
    expect(n).toBe(1);
  });

  it("serializes concurrent refunds of the same remaining quantity", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "conc-qty",
      financialCalculationVersion: 2,
    });
    const [a, b] = await Promise.all([
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 2 }], { deviceId: DEV_A1, grant: grantA1 }),
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 2 }], { deviceId: DEV_A2, grant: grantA2 }),
    ]);
    const events = await sql<{ amount: number }[]>`
      SELECT (payload->>'amountCents')::int AS amount FROM pos_receipt_events
      WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')
    `;
    const refunded = events.reduce((s, row) => s + row.amount, 0);
    const winners = [a, b].filter((row) => row.ok);
    expect(events).toHaveLength(1);
    expect(refunded).toBe(14000);
    expect(winners).toHaveLength(1);
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1);
  });

  it("rejects concurrent full and partial over-refunds without negative remainders", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "conc-full-partial",
      financialCalculationVersion: 2,
    });
    const [full, partial] = await Promise.all([
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 2 }]),
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { deviceId: DEV_A2, grant: grantA2 }),
    ]);
    const events = await sql<{ amount: number; tax: number; net: number }[]>`
      SELECT (payload->>'amountCents')::int AS amount, (payload->>'taxCents')::int AS tax, (payload->>'netCents')::int AS net
      FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')
    `;
    const refunded = events.reduce((s, row) => s + row.amount, 0);
    expect(refunded).toBeLessThanOrEqual(14000);
    expect(refunded).toBeGreaterThan(0);
    expect(events.every((row) => row.net >= 0 && row.tax >= 0)).toBe(true);
    expect([full.ok, partial.ok].filter(Boolean).length).toBeGreaterThanOrEqual(1);
    const [receipt] = await sql<{ status: string }[]>`SELECT status FROM pos_receipts WHERE id = ${sale.receiptId}::uuid`;
    if (refunded === 14000) expect(receipt.status).toBe("refunded");
  });

  it("replays concurrent same-key same-payload and conflicts different payloads", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "conc-key",
      financialCalculationVersion: 2,
    });
    const sameKey = randomUUID();
    const [r1, r2] = await Promise.all([
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { idempotencyKey: sameKey }),
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], { idempotencyKey: sameKey, deviceId: DEV_A2, grant: grantA2 }),
    ]);
    expect(r1.ok && r2.ok).toBe(true);
    const n = Number(
      (await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')`)[0]?.n,
    );
    expect(n).toBe(1);

    const sale2 = await ingestV2({
      ...authA,
      localSuffix: "conc-key-diff",
      financialCalculationVersion: 2,
    });
    const diffKey = randomUUID();
    const [d1, d2] = await Promise.all([
      posRefund(sale2.receiptId!, [{ lineIndex: 0, qty: 1 }], { idempotencyKey: diffKey }),
      posRefund(sale2.receiptId!, [{ lineIndex: 0, qty: 2 }], { idempotencyKey: diffKey, deviceId: DEV_A2, grant: grantA2 }),
    ]);
    const n2 = Number(
      (await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM pos_receipt_events WHERE receipt_id = ${sale2.receiptId}::uuid AND event_type IN ('refund','partial_refund')`)[0]?.n,
    );
    expect(n2).toBeLessThanOrEqual(1);
    expect([d1.ok, d2.ok].some((ok) => ok) || [d1, d2].some((row) => !row.ok && "code" in row && row.code === "idempotency_conflict")).toBe(true);
  });

  it("rejects admin amount-only on version 2 and concurrent POS still cannot over-refund", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "admin",
      financialCalculationVersion: 2,
    });
    const admin = await executeAdminAmountRefund({
      receiptId: sale.receiptId!,
      amountCents: 7000,
      reasonCode: "customer_request",
      refundPaymentMethod: "card",
      idempotencyKey: randomUUID(),
      adminUserId: "tax1d2v-admin",
    });
    expect(admin.ok).toBe(false);
    if (!admin.ok) expect(admin.code).toBe("version2_amount_only_unsupported");
    const [pos, admin2] = await Promise.all([
      posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 2 }]),
      executeAdminAmountRefund({
        receiptId: sale.receiptId!,
        amountCents: 14000,
        reasonCode: "customer_request",
        refundPaymentMethod: "card",
        idempotencyKey: randomUUID(),
        adminUserId: "tax1d2v-admin",
      }),
    ]);
    expect(admin2.ok).toBe(false);
    if (!admin2.ok) expect(admin2.code).toBe("version2_amount_only_unsupported");
    expect(pos.ok).toBe(true);
    const n = Number(
      (await sql<{ n: string }[]>`SELECT count(*)::text AS n FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')`)[0]?.n,
    );
    expect(n).toBe(1);
  });

  it("isolates organizations and ignores mutated order lines", async () => {
    const sale = await ingestV2({
      ...authA,
      localSuffix: "iso",
      financialCalculationVersion: 2,
    });
    const other = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }], {
      grant: { ...grantA1, orgId: ORG_B, customerId: CUST_B, deviceId: DEV_B },
      deviceId: DEV_B,
    });
    expect(other.ok).toBe(false);
    await sql`UPDATE pos_order_lines SET unit_price_cents = 1, line_total_cents = 1 WHERE org_id = ${ORG_A}::uuid`;
    const refund = await posRefund(sale.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(refund.ok).toBe(true);
    if (!refund.ok) return;
    expect(refund.data.amountCents).toBe(7000);
    expect(refund.data.taxCents).toBe(1118);
    const [oline] = await sql<{ final_gross_cents: number }[]>`
      SELECT final_gross_cents FROM pos_receipt_original_lines WHERE receipt_id = ${sale.receiptId}::uuid
    `;
    expect(oline.final_gross_cents).toBe(14000);
  });

  it("reconciles mixed rates, discounts, fractional qty and tiny remainders", async () => {
    const mixed = await ingestV2({
      ...authA,
      localSuffix: "mixed",
      financialCalculationVersion: 2,
      grossCents: 21900,
      taxCents: 1900,
      netCents: 20000,
      originalLines: [
        {
          ...originalLine,
          originalLineId: "mix-a",
          lineIndex: 0,
          quantity: 1,
          unitPriceCents: 11900,
          preDiscountGrossCents: 11900,
          finalGrossCents: 11900,
          taxCents: 1900,
          netCents: 10000,
          taxRateBps: 1900,
        },
        {
          ...originalLine,
          originalLineId: "mix-b",
          lineIndex: 1,
          sku: "ZERO",
          quantity: 1,
          unitPriceCents: 10000,
          preDiscountGrossCents: 10000,
          finalGrossCents: 10000,
          taxCents: 0,
          netCents: 10000,
          taxRateBps: 0,
        },
      ],
    });
    const first = await posRefund(mixed.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok && first.ok && first.data.taxCents).toBe(1900);

    const discounted = await ingestV2({
      ...authA,
      localSuffix: "disc",
      financialCalculationVersion: 2,
      grossCents: 12600,
      taxCents: 2012,
      netCents: 10588,
      itemDiscountCents: 700,
      cartDiscountCents: 700,
    });
    const full = await posRefund(discounted.receiptId!, [{ lineIndex: 0, qty: 2 }]);
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    expect(full.data.amountCents).toBe(12600);
    expect(full.data.netCents + Number(full.data.taxCents)).toBe(12600);

    const frac = await ingestV2({
      ...authA,
      localSuffix: "frac",
      financialCalculationVersion: 2,
      qty: 1.5,
      grossCents: 10500,
      taxCents: 1676,
      netCents: 8824,
      unitPriceCents: 7000,
    });
    const slice = await posRefund(frac.receiptId!, [{ lineIndex: 0, qty: 0.5 }]);
    expect(slice.ok).toBe(true);
    if (!slice.ok) return;
    expect(Number(slice.data.netCents)).toBeGreaterThanOrEqual(0);
    const rest = await posRefund(frac.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(rest.ok).toBe(true);
    if (!rest.ok) return;
    expect(Number(slice.data.amountCents) + Number(rest.data.amountCents)).toBe(10500);
    expect(Number(slice.data.taxCents) + Number(rest.data.taxCents)).toBe(1676);

    const tiny = await ingestV2({
      ...authA,
      localSuffix: "tiny",
      financialCalculationVersion: 2,
      qty: 2,
      unitPriceCents: 4,
      itemDiscountCents: 1,
      grossCents: 7,
      taxCents: 1,
      netCents: 6,
    });
    expect(tiny.receiptId).toBeTruthy();
    const t1 = await posRefund(tiny.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    const t2 = await posRefund(tiny.receiptId!, [{ lineIndex: 0, qty: 1 }]);
    expect(t1.ok && t2.ok).toBe(true);
    if (!t1.ok || !t2.ok) return;
    expect(Number(t1.data.netCents)).toBeGreaterThanOrEqual(0);
    expect(Number(t2.data.netCents)).toBeGreaterThanOrEqual(0);
    expect(Number(t1.data.amountCents) + Number(t2.data.amountCents)).toBe(7);
    expect(Number(t1.data.taxCents) + Number(t2.data.taxCents)).toBe(1);
  });
});
