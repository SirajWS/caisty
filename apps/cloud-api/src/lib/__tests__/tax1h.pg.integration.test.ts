import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { formatMinorUnits } from "../../../../../packages/business-currency/src/index.ts";
import { PosSyncService } from "../../posSync/PosSyncService.js";
import {
  executePosLineRefund,
  getPosRefundable,
} from "../posRefundService.js";
import { loadReceiptSnapshotByIdentity } from "../receiptSnapshot.js";
import { buildPortalReceiptTimeline } from "../portalReceiptTimeline.js";
import { RECEIPT_EVENT_TYPES } from "../receiptEventTypes.js";

const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "1f100001-aaaa-4aa1-8a01-0000000000a1";
const CUST = "1f100002-aaaa-4aa1-8a01-0000000000a2";
const LIC = "1f100003-aaaa-4aa1-8a01-0000000000a3";
const DEV = "1f100004-aaaa-4aa1-8a01-0000000000a4";

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures/tax1h");

function loadEvents(name: string) {
  const raw = JSON.parse(readFileSync(join(fixtureDir, name), "utf8")) as {
    events?: Array<{ eventId: string; type: string; payload: Record<string, unknown> }>;
    cases?: Record<string, Array<{ eventId: string; type: string; payload: Record<string, unknown> }>>;
  };
  return raw;
}

function retarget(
  events: Array<{ eventId: string; type: string; payload: Record<string, unknown> }>,
  localId: string,
) {
  return events.map((event) => {
    const payload = structuredClone(event.payload);
    if (typeof payload.localOrderId === "string") payload.localOrderId = localId;
    if (typeof payload.localReceiptId === "string") payload.localReceiptId = localId;
    if (typeof payload.localPaymentId === "string") payload.localPaymentId = `${localId}-pay`;
    return { eventId: randomUUID(), type: event.type, payload };
  });
}

type MerchantSnap = {
  k18: string;
  k17: string;
  nov29: string;
  nov28: string;
  nov27: string;
  merchantHash: string;
};

describe.skipIf(!LIVE)("TAX.1h live PostgreSQL POS-to-Cloud integration", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  let beforeMerchant: MerchantSnap;
  const sync = new PosSyncService();
  const auth = {
    orgId: ORG,
    customerId: CUST,
    deviceId: DEV,
    licenseId: LIC,
  };
  const grant = {
    typ: "pos_refund_grant" as const,
    scope: "refund.execute" as const,
    customerId: CUST,
    orgId: ORG,
    deviceId: DEV,
  };

  async function merchantSnap(): Promise<MerchantSnap> {
    const k18 = (
      await sql<{ row: string }[]>`
        SELECT r.receipt_number||'|'||r.status||'|'||r.gross_cents||'|'||r.net_cents||'|'||r.tax_cents||'|'||coalesce(r.financial_calculation_version::text,'')||'|'||
          (SELECT count(*) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))||'|'||
          (SELECT coalesce(sum((e.payload->>'amountCents')::int),0) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))
          AS row
        FROM pos_receipts r WHERE r.org_id = ${MERCHANT_ORG}::uuid AND r.receipt_number = 'R20261129-K18-0001'
      `
    )[0]?.row;
    const k17 = (
      await sql<{ row: string }[]>`
        SELECT r.receipt_number||'|'||r.status||'|'||r.gross_cents||'|'||r.net_cents||'|'||r.tax_cents||'|'||coalesce(r.financial_calculation_version::text,'')||'|'||
          (SELECT count(*) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))||'|'||
          (SELECT coalesce(sum((e.payload->>'amountCents')::int),0) FROM pos_receipt_events e WHERE e.receipt_id=r.id AND e.event_type IN ('refund','partial_refund'))
          AS row
        FROM pos_receipts r WHERE r.org_id = ${MERCHANT_ORG}::uuid AND r.receipt_number = 'R20261129-K17-0001'
      `
    )[0]?.row;
    const nov29 = (
      await sql<{ row: string }[]>`
        SELECT count(*)::text||'|'||coalesce(sum(gross_cents),0)::text||'|'||coalesce(sum(net_cents),0)::text||'|'||coalesce(sum(tax_cents),0)::text
        FROM pos_receipts
        WHERE org_id = ${MERCHANT_ORG}::uuid AND sold_at >= '2026-11-28 23:00:00+00' AND sold_at < '2026-11-29 23:00:00+00'
          AND receipt_number LIKE 'R20261129-K%'
      `
    )[0]?.row;
    const nov28 = (
      await sql<{ row: string }[]>`
        SELECT count(*)::text||'|'||coalesce(sum(gross_cents),0)::text FROM pos_receipts
        WHERE org_id = ${MERCHANT_ORG}::uuid AND receipt_number LIKE 'R20261128-K%'
      `
    )[0]?.row;
    const nov27 = (
      await sql<{ row: string }[]>`
        SELECT count(*)::text FROM pos_receipts
        WHERE org_id = ${MERCHANT_ORG}::uuid AND receipt_number LIKE 'R20261127-K%'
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
      nov29: nov29 || "",
      nov28: nov28 || "",
      nov27: nov27 || "",
      merchantHash: merchantHash || "",
    };
  }

  async function cleanupIsolated() {
    // RECEIPT.IMMUTABILITY.DB.1 (054): receipt events and original lines are append-only;
    // they are removed by the ON DELETE CASCADE of the pos_receipts delete below.
    await sql`DELETE FROM pos_sale_payments WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_order_lines WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_receipts WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_orders WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_sync_events WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_sync_batches WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM idempotency_keys WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM devices WHERE id = ${DEV}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${LIC}`;
    await sql`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await sql`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

  async function ingestPosEvents(
    events: Array<{ eventId: string; type: string; payload: Record<string, unknown> }>,
    localId: string,
  ) {
    const targeted = retarget(events, localId);
    const result = await sync.processBatch(
      { batch: { batchId: randomUUID() }, events: targeted as never },
      auth,
    );
    const [receipt] = await sql<{ id: string }[]>`
      SELECT id FROM pos_receipts
      WHERE org_id = ${ORG}::uuid AND local_receipt_id = ${localId}
      LIMIT 1
    `;
    return { result, localId, receiptId: receipt?.id ?? null, events: targeted, batchId: result.posBatchId };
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
    expect(beforeMerchant.k18).toContain("partial_refund|14000|11340|2660||1|7000");
    expect(beforeMerchant.k17).toContain("refunded|14000|11340|2660||1|14000");
    await cleanupIsolated();
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'TAX.1h Isolated', 'tax1h-iso')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'TAX1H', 'tax1h@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, 'CSTY-TAX1H', 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'TAX1H POS', 'pos', 'active', ${LIC})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'TAX1H Isolated', 'TND', 'TN')`;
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

  it("ingests unmodified POS-generated TND CASH and CARD payloads", async () => {
    const cashFile = loadEvents("tnd-cash.json");
    const cardFile = loadEvents("tnd-card.json");
    expect(cashFile.events?.[0]?.payload).toBeTruthy();
    const cashReceipt = cashFile.events?.find((e) => e.type === "receipt")?.payload;
    expect(cashReceipt).toMatchObject({
      financialCalculationVersion: 2,
      grossCents: 14000,
      netCents: 11765,
      taxCents: 2235,
      currency: "TND",
    });
    const cash = await ingestPosEvents(cashFile.events!, "tax1h-cash-live");
    expect(cash.result.failed).toEqual([]);
    expect(cash.receiptId).toBeTruthy();
    const [row] = await sql<
      {
        gross_cents: number;
        net_cents: number;
        tax_cents: number;
        financial_calculation_version: number | null;
        currency: string;
      }[]
    >`SELECT gross_cents, net_cents, tax_cents, financial_calculation_version, currency FROM pos_receipts WHERE id = ${cash.receiptId}::uuid`;
    expect(row).toMatchObject({
      gross_cents: 14000,
      net_cents: 11765,
      tax_cents: 2235,
      financial_calculation_version: 2,
      currency: "TND",
    });
    const lines = await sql<
      {
        quantity: string;
        unit_price_cents: number;
        tax_rate_bps: number;
        final_gross_cents: number;
        tax_cents: number;
        net_cents: number;
        original_line_id: string | null;
        item_discount_cents: number;
        cart_discount_cents: number;
      }[]
    >`SELECT quantity::text, unit_price_cents, tax_rate_bps, final_gross_cents, tax_cents, net_cents, original_line_id, item_discount_cents, cart_discount_cents
      FROM pos_receipt_original_lines WHERE receipt_id = ${cash.receiptId}::uuid`;
    expect(lines).toHaveLength(1);
    expect(Number(lines[0].quantity)).toBe(2);
    expect(lines[0]).toMatchObject({
      unit_price_cents: 7000,
      tax_rate_bps: 1900,
      final_gross_cents: 14000,
      tax_cents: 2235,
      net_cents: 11765,
      original_line_id: "tax1h-burger-line",
      item_discount_cents: 0,
      cart_discount_cents: 0,
    });
    const identity = cash.result.receiptIdentities?.find(
      (item: { localReceiptId: string }) => item.localReceiptId === "tax1h-cash-live",
    );
    expect(identity?.cloudReceiptId).toBe(cash.receiptId);

    const card = await ingestPosEvents(cardFile.events!, "tax1h-card-live");
    expect(card.result.failed).toEqual([]);
    const [pay] = await sql<{ method: string; amount_cents: number }[]>`
      SELECT method, amount_cents FROM pos_sale_payments
      WHERE org_id = ${ORG}::uuid AND local_receipt_id = 'tax1h-card-live'
    `;
    expect(pay).toMatchObject({ method: "card", amount_cents: 14000 });
  });

  it("replays the same POS payload without duplicating receipts or original lines", async () => {
    const cashFile = loadEvents("tnd-cash.json");
    const first = await ingestPosEvents(cashFile.events!, "tax1h-replay");
    expect(first.receiptId).toBeTruthy();
    const receiptOnly = first.events.filter((event) => event.type === "receipt");
    const replay = await sync.processBatch(
      { batch: { batchId: randomUUID() }, events: receiptOnly as never },
      auth,
    );
    expect(replay.failed).toEqual([]);
    const sameBatch = await sync.processBatch(
      { batch: { batchId: first.batchId }, events: first.events as never },
      auth,
    );
    expect(sameBatch.ok).toBe(true);
    const counts = await sql<{ receipts: string; lines: string }[]>`
      SELECT
        (SELECT count(*)::text FROM pos_receipts WHERE org_id = ${ORG}::uuid AND local_receipt_id = 'tax1h-replay') AS receipts,
        (SELECT count(*)::text FROM pos_receipt_original_lines ol JOIN pos_receipts r ON r.id = ol.receipt_id WHERE r.local_receipt_id = 'tax1h-replay') AS lines
    `;
    expect(counts[0]).toMatchObject({ receipts: "1", lines: "1" });
  });

  it("rejects a conflicting replay that would overwrite original amounts", async () => {
    const cashFile = loadEvents("tnd-cash.json");
    const first = await ingestPosEvents(cashFile.events!, "tax1h-conflict");
    const mutated = retarget(cashFile.events!, "tax1h-conflict").map((event) => {
      if (event.type !== "receipt") return event;
      return {
        ...event,
        payload: { ...event.payload, taxCents: 2660, netCents: 11340 },
      };
    });
    const conflict = await sync.processBatch(
      { batch: { batchId: randomUUID() }, events: mutated as never },
      auth,
    );
    expect(conflict.failed.length).toBeGreaterThan(0);
    const [row] = await sql<{ tax_cents: number; net_cents: number }[]>`
      SELECT tax_cents, net_cents FROM pos_receipts WHERE id = ${first.receiptId}::uuid
    `;
    expect(row).toMatchObject({ tax_cents: 2235, net_cents: 11765 });
  });

  it("returns Cloud snapshot fields that round-trip through JSON", async () => {
    const cashFile = loadEvents("tnd-cash.json");
    const sale = await ingestPosEvents(cashFile.events!, "tax1h-snap");
    const loaded = await loadReceiptSnapshotByIdentity(ORG, sale.receiptId!, DEV);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.snapshot).toMatchObject({
      financialCalculationVersion: 2,
      currency: "TND",
      currencyPrecision: 3,
      grossCents: 14000,
      netCents: 11765,
      taxCents: 2235,
      originalPaymentMethod: "cash",
      originalLinesAuthoritative: true,
    });
    expect(loaded.snapshot.originalLines?.[0]).toMatchObject({
      originalLineId: "tax1h-burger-line",
      originalQty: 2,
      unitPriceCents: 7000,
      originalLineGrossCents: 14000,
      originalLineTaxCents: 2235,
      originalLineNetCents: 11765,
      taxRateBps: 1900,
    });
    const refundable = await getPosRefundable({
      orgId: ORG,
      deviceId: DEV,
      receiptId: sale.receiptId!,
    });
    expect(refundable.ok).toBe(true);
    if (refundable.ok) {
      expect(refundable.data).toMatchObject({
        originalGrossCents: 14000,
        remainingAmountCents: 14000,
        remainingTaxCents: 2235,
        remainingNetCents: 11765,
      });
    }
    const reloaded = JSON.parse(JSON.stringify(loaded.snapshot));
    expect(reloaded.taxCents).toBe(2235);
    expect(reloaded.financialCalculationVersion).toBe(2);
  });

  it("ingests additional POS-generated currency, rate and discount fixtures", async () => {
    const extra = loadEvents("additional-events.json").cases!;
    await sql`UPDATE business_profiles SET currency = 'EUR' WHERE org_id = ${ORG}::uuid`;
    const eur = await ingestPosEvents(extra.eur, "tax1h-eur");
    expect(eur.result.failed).toEqual([]);
    const [eurRow] = await sql<{ gross_cents: number; tax_cents: number; currency: string }[]>`
      SELECT gross_cents, tax_cents, currency FROM pos_receipts WHERE id = ${eur.receiptId}::uuid
    `;
    expect(eurRow).toMatchObject({ gross_cents: 1400, tax_cents: 224, currency: "EUR" });

    await sql`UPDATE business_profiles SET currency = 'LYD' WHERE org_id = ${ORG}::uuid`;
    const lyd = await ingestPosEvents(extra.lyd, "tax1h-lyd");
    expect(lyd.result.failed).toEqual([]);
    const [lydRow] = await sql<{ tax_cents: number; currency: string }[]>`
      SELECT tax_cents, currency FROM pos_receipts WHERE id = ${lyd.receiptId}::uuid
    `;
    expect(lydRow).toMatchObject({ tax_cents: 2235, currency: "LYD" });

    await sql`UPDATE business_profiles SET currency = 'TND' WHERE org_id = ${ORG}::uuid`;
    for (const [name, events] of Object.entries(extra)) {
      if (name === "eur" || name === "lyd") continue;
      const sale = await ingestPosEvents(events, `tax1h-${name}`);
      expect(sale.result.failed, name).toEqual([]);
      expect(sale.receiptId, name).toBeTruthy();
    }
    const [mixed] = await sql<{ n: string }[]>`
      SELECT count(*)::text AS n FROM pos_receipt_original_lines ol
      JOIN pos_receipts r ON r.id = ol.receipt_id
      WHERE r.local_receipt_id = 'tax1h-mixed'
    `;
    expect(mixed.n).toBe("2");
  });

  it("allocates sequential qty-1 refunds on the POS-generated snapshot as 1118 then 1117", async () => {
    const cashFile = loadEvents("tnd-cash.json");
    const sale = await ingestPosEvents(cashFile.events!, "tax1h-refund");
    const first = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEV,
      receiptId: sale.receiptId!,
      idempotencyKey: randomUUID(),
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant,
      employee: { employeeId: "emp-pg", permissions: ["refunds.partial", "refunds.full"] },
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.data).toMatchObject({
        amountCents: 7000,
        taxCents: 1118,
        netCents: 5882,
      });
    }
    const second = await executePosLineRefund({
      orgId: ORG,
      deviceId: DEV,
      receiptId: sale.receiptId!,
      idempotencyKey: randomUUID(),
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant,
      employee: { employeeId: "emp-pg", permissions: ["refunds.partial", "refunds.full"] },
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.data).toMatchObject({
        amountCents: 7000,
        taxCents: 1117,
        netCents: 5883,
      });
    }
  });

  it("formats historical merchant refund timeline as 14.000 and 7.000 TND", async () => {
    const k17 = await sql<{ payload: Record<string, unknown>; occurred_at: Date; id: string; event_type: string; actor: string | null; schema_version: number }[]>`
      SELECT e.id, e.event_type, e.occurred_at, e.actor, e.payload, e.schema_version
      FROM pos_receipt_events e
      JOIN pos_receipts r ON r.id = e.receipt_id
      WHERE r.receipt_number = 'R20261129-K17-0001' AND e.event_type IN ('refund','partial_refund')
    `;
    const k18 = await sql<{ payload: Record<string, unknown>; occurred_at: Date; id: string; event_type: string; actor: string | null; schema_version: number }[]>`
      SELECT e.id, e.event_type, e.occurred_at, e.actor, e.payload, e.schema_version
      FROM pos_receipt_events e
      JOIN pos_receipts r ON r.id = e.receipt_id
      WHERE r.receipt_number = 'R20261129-K18-0001' AND e.event_type IN ('refund','partial_refund')
    `;
    expect(k17[0]?.payload?.amountCents).toBe(14000);
    expect(k18[0]?.payload?.amountCents).toBe(7000);
    const t17 = buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T10:00:00.000Z"),
      currency: "TND",
      events: k17.map((row) => ({
        id: row.id,
        receiptId: "k17",
        eventType: row.event_type as typeof RECEIPT_EVENT_TYPES.REFUND,
        occurredAt: row.occurred_at.toISOString(),
        actor: row.actor,
        payload: row.payload,
        schemaVersion: row.schema_version,
      })),
    });
    const t18 = buildPortalReceiptTimeline({
      soldAt: new Date("2026-11-29T10:00:00.000Z"),
      currency: "TND",
      events: k18.map((row) => ({
        id: row.id,
        receiptId: "k18",
        eventType: row.event_type as typeof RECEIPT_EVENT_TYPES.PARTIAL_REFUND,
        occurredAt: row.occurred_at.toISOString(),
        actor: row.actor,
        payload: row.payload,
        schemaVersion: row.schema_version,
      })),
    });
    expect(t17.find((e) => e.kind === "refund")?.summary).toContain(
      formatMinorUnits(14000, "TND", "en-GB"),
    );
    expect(t18.find((e) => e.kind === "partial_refund")?.summary).toContain(
      formatMinorUnits(7000, "TND", "en-GB"),
    );
    expect(t17.find((e) => e.kind === "refund")?.summary).not.toMatch(/140[.,]000/);
    expect(t18.find((e) => e.kind === "partial_refund")?.summary).not.toMatch(/70[.,]000/);
  });
});
