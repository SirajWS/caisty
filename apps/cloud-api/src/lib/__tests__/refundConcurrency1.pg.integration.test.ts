import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PosSyncService } from "../../posSync/PosSyncService.js";
import { executeAdminAmountRefund, executePosLineRefund } from "../posRefundService.js";
import { changeReceiptPayment } from "../receiptMutationService.js";

/**
 * REFUND.CONCURRENCY.1 — refund financial integrity under concurrency, against
 * live PostgreSQL (application client as the API uses it; fixtures through a
 * privileged connection). Isolated synthetic organizations only (one TND with
 * three decimals, one EUR with two), removed afterwards; merchant financial
 * rows are fingerprinted before and after and must be identical.
 *
 * Skipped unless CAISTY_PG_INTEGRATION=1 (run inside the Cloud API container).
 * RC1_ITERATIONS (default 5) repeats every concurrent scenario on fresh receipts.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const ITER = Math.max(1, Number(process.env.RC1_ITERATIONS || 5));

const ORG_C = "5ec7c001-cccc-4cc1-8c01-0000005ec7c1"; // TND (3 decimals)
const ORG_D = "5ec7d001-dddd-4dd1-8d01-0000005ec7d1"; // EUR (2 decimals)
const CUST_C = "5ec7c002-cccc-4cc1-8c01-0000005ec7c1";
const CUST_D = "5ec7d002-dddd-4dd1-8d01-0000005ec7d1";
const LIC_C = "5ec7c003-cccc-4cc1-8c01-0000005ec7c1";
const LIC_D = "5ec7d003-dddd-4dd1-8d01-0000005ec7d1";
const DEV_C1 = "5ec7c004-cccc-4cc1-8c01-0000005ec7c1";
const DEV_C2 = "5ec7c005-cccc-4cc1-8c01-0000005ec7c1";
const DEV_D1 = "5ec7d004-dddd-4dd1-8d01-0000005ec7d1";
const DEV_D2 = "5ec7d005-dddd-4dd1-8d01-0000005ec7d1";
const ISOLATED = [ORG_C, ORG_D];
const FULL = ["refunds.partial", "refunds.full"];

type Org = { orgId: string; customerId: string; licenseId: string; d1: string; d2: string; currency: string };
const C: Org = { orgId: ORG_C, customerId: CUST_C, licenseId: LIC_C, d1: DEV_C1, d2: DEV_C2, currency: "TND" };
const D: Org = { orgId: ORG_D, customerId: CUST_D, licenseId: LIC_D, d1: DEV_D1, d2: DEV_D2, currency: "EUR" };

type Sale = { receiptId: string; gross: number; tax: number; org: Org };

describe.skipIf(!LIVE)("REFUND.CONCURRENCY.1 live PostgreSQL", () => {
  let sql: ReturnType<typeof postgres>;
  let merchantBefore = "";
  const sync = new PosSyncService();
  let seq = 0;

  /** Fingerprint of every financial row outside the isolated organizations. */
  async function merchantFingerprint(): Promise<string> {
    const rows = await sql<{ t: string; n: string; h: string }[]>`
      SELECT 'receipts' t, count(*)::text n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), '')) h
        FROM pos_receipts x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'events', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_events x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'payments', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_sale_payments x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'orders', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_orders x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'original_lines', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_original_lines x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
    `;
    return rows.map((r) => `${r.t}:${r.n}:${r.h}`).join("|");
  }

  async function dropFailTrigger() {
    await sql.unsafe("DROP TRIGGER IF EXISTS rc1_fail_trg ON pos_receipts");
    await sql.unsafe("DROP FUNCTION IF EXISTS rc1_fail_update()");
  }

  async function cleanupIsolated() {
    await dropFailTrigger();
    for (const orgId of ISOLATED) {
      // RECEIPT.IMMUTABILITY.DB.1 (054): receipt events and original lines are append-only;
      // they are removed by the ON DELETE CASCADE of the pos_receipts delete below.
      await sql`DELETE FROM pos_sale_payments WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_order_lines WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_receipts WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_orders WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_sync_events WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM pos_sync_batches WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM idempotency_keys WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM devices WHERE org_id = ${orgId}::uuid`;
    }
    await sql`DELETE FROM licenses WHERE id IN (${LIC_C}, ${LIC_D})`;
    await sql`DELETE FROM business_profiles WHERE org_id IN (${ORG_C}::uuid, ${ORG_D}::uuid)`;
    await sql`DELETE FROM customers WHERE id IN (${CUST_C}::uuid, ${CUST_D}::uuid)`;
    await sql`DELETE FROM orgs WHERE id IN (${ORG_C}::uuid, ${ORG_D}::uuid)`;
  }

  /**
   * One sale line of `qty` × `unit` with 19 % VAT included. version 2 stores
   * authoritative original lines; version null is a legacy (amount-only) receipt.
   */
  async function ingest(org: Org, opts: { qty?: number; unit?: number; version?: 2 | null; method?: string } = {}): Promise<Sale> {
    const qty = opts.qty ?? 2;
    const unit = opts.unit ?? 7000;
    const gross = qty * unit;
    const net = Math.round(gross / 1.19);
    const tax = gross - net;
    const version = opts.version === undefined ? 2 : opts.version;
    const stamp = `${Date.now()}-${++seq}`;
    const localOrderId = `rc1-order-${stamp}`;
    const localReceiptId = `rc1-rcpt-${stamp}`;
    const soldAt = new Date().toISOString();
    const line = {
      lineIndex: 0,
      originalLineId: `rc1-line-${stamp}`,
      productName: "RC1 Item",
      sku: "RC1",
      quantity: qty,
      unitPriceCents: unit,
      preDiscountGrossCents: gross,
      itemDiscountCents: 0,
      cartDiscountCents: 0,
      finalGrossCents: gross,
      taxCents: tax,
      netCents: net,
      taxRateBps: 1900,
    };
    const receipt: Record<string, unknown> = {
      localReceiptId, localOrderId, netCents: net, taxCents: tax, grossCents: gross,
      currency: org.currency, soldAt, fiscalStatus: "pending",
    };
    if (version === 2) {
      receipt.financialCalculationVersion = 2;
      receipt.originalLines = [line];
    }
    await sync.processBatch(
      {
        // Request-level identity fields of PosSyncBatchRequest. processBatch
        // authorizes via the auth context below; the key is the synthetic
        // fixture value of this isolated org, not a real licence key.
        deviceId: org.d1,
        licenseKey: org.currency === "TND" ? "SYNT-RC1-TND" : "SYNT-RC1-EUR",
        batch: { batchId: randomUUID() },
        events: [
          {
            eventId: randomUUID(),
            type: "order",
            payload: {
              localOrderId, status: "closed", totalCents: gross, currency: org.currency, soldAt,
              lines: [{ lineIndex: 0, productName: line.productName, sku: line.sku, quantity: qty, unitPriceCents: unit, lineTotalCents: gross, taxRateBps: 1900 }],
            },
          },
          { eventId: randomUUID(), type: "receipt", payload: receipt as never },
          {
            eventId: randomUUID(),
            type: "payment",
            payload: { localPaymentId: `rc1-pay-${stamp}`, localOrderId, localReceiptId, method: opts.method ?? "card", amountCents: gross, currency: org.currency, paidAt: soldAt },
          },
        ],
      },
      { orgId: org.orgId, customerId: org.customerId, deviceId: org.d1, licenseId: org.licenseId },
    );
    const [row] = await sql<{ id: string; gross_cents: number; tax_cents: number }[]>`
      SELECT id, gross_cents, tax_cents FROM pos_receipts WHERE org_id = ${org.orgId}::uuid AND local_receipt_id = ${localReceiptId}
    `;
    expect(row, "ingested receipt").toBeTruthy();
    expect(row.gross_cents).toBe(gross);
    return { receiptId: row.id, gross, tax: row.tax_cents, org };
  }

  function pos(sale: Sale, qty: number, extra: { device?: 1 | 2; permissions?: string[]; key?: string; grantOrg?: string } = {}) {
    const deviceId = extra.device === 2 ? sale.org.d2 : sale.org.d1;
    return executePosLineRefund({
      orgId: sale.org.orgId,
      deviceId,
      receiptId: sale.receiptId,
      idempotencyKey: extra.key ?? randomUUID(),
      reasonCode: "customer_request",
      refundPaymentMethod: "card",
      lines: [{ lineIndex: 0, qty }],
      grant: { typ: "pos_refund_grant", scope: "refund.execute", customerId: sale.org.customerId, orgId: extra.grantOrg ?? sale.org.orgId, deviceId },
      employee: { employeeId: "rc1-emp", permissions: extra.permissions ?? FULL },
    });
  }

  function admin(sale: Sale, amountCents: number, key?: string) {
    return executeAdminAmountRefund({
      receiptId: sale.receiptId,
      amountCents,
      reasonCode: "customer_request",
      refundPaymentMethod: "card",
      idempotencyKey: key ?? randomUUID(),
      adminUserId: "rc1-admin",
    });
  }

  async function state(sale: Sale) {
    const events = await sql<{ amount: number; tax: number; net: number; type: string }[]>`
      SELECT (payload->>'amountCents')::int AS amount, (payload->>'taxCents')::int AS tax,
             (payload->>'netCents')::int AS net, event_type AS type
      FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type IN ('refund','partial_refund')
      ORDER BY occurred_at, id
    `;
    const [r] = await sql<{ status: string }[]>`SELECT status FROM pos_receipts WHERE id = ${sale.receiptId}::uuid`;
    const refunded = events.reduce((s, e) => s + e.amount, 0);
    const refundedTax = events.reduce((s, e) => s + e.tax, 0);
    return { events, status: r.status, refunded, refundedTax };
  }

  /** Invariants that must hold after any interleaving. */
  async function assertConsistent(sale: Sale) {
    const s = await state(sale);
    expect(s.refunded, "refunded ≤ original").toBeLessThanOrEqual(sale.gross);
    expect(s.refundedTax, "refunded tax ≤ original tax").toBeLessThanOrEqual(sale.tax);
    for (const e of s.events) {
      expect(e.amount).toBeGreaterThan(0);
      expect(e.tax).toBeGreaterThanOrEqual(0);
      expect(e.net).toBeGreaterThanOrEqual(0);
      expect(e.net + e.tax, "net + tax = amount").toBe(e.amount);
    }
    const expected = s.refunded === 0 ? "active" : s.refunded === sale.gross ? "refunded" : "partial_refund";
    expect(s.status, "status matches refunded total").toBe(expected);
    if (s.refunded === sale.gross) expect(s.refundedTax, "full refund returns all tax").toBe(sale.tax);
    return s;
  }

  beforeAll(async () => {
    const url = process.env.DATABASE_URL || "";
    if (!url) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    if (url.includes("localhost") || url.includes("127.0.0.1")) {
      throw new Error("Live PostgreSQL verification must use the Docker-internal DATABASE_URL");
    }
    sql = postgres(url, { max: 4, connect_timeout: 8, onnotice: () => {} });
    await cleanupIsolated();
    merchantBefore = await merchantFingerprint();
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG_C}::uuid, 'RC1 Isolated TND', 'rc1-tnd'), (${ORG_D}::uuid, 'RC1 Isolated EUR', 'rc1-eur')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST_C}::uuid, ${ORG_C}::uuid, 'RC1 TND', 'rc1.tnd@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb),
             (${CUST_D}::uuid, ${ORG_D}::uuid, 'RC1 EUR', 'rc1.eur@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC_C}, ${ORG_C}, ${CUST_C}, 'SYNT-RC1-TND', 'pro', 4, 'active'),
             (${LIC_D}, ${ORG_D}, ${CUST_D}, 'SYNT-RC1-EUR', 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV_C1}::uuid, ${ORG_C}::uuid, ${CUST_C}::uuid, 'RC1 C1', 'pos', 'active', ${LIC_C}),
             (${DEV_C2}::uuid, ${ORG_C}::uuid, ${CUST_C}::uuid, 'RC1 C2', 'pos', 'active', ${LIC_C}),
             (${DEV_D1}::uuid, ${ORG_D}::uuid, ${CUST_D}::uuid, 'RC1 D1', 'pos', 'active', ${LIC_D}),
             (${DEV_D2}::uuid, ${ORG_D}::uuid, ${CUST_D}::uuid, 'RC1 D2', 'pos', 'active', ${LIC_D})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG_C}::uuid, 'RC1 TND', 'TND', 'TN'), (${ORG_D}::uuid, 'RC1 EUR', 'EUR', 'DE')`;
  }, 60_000);

  afterAll(async () => {
    if (!sql) return;
    try {
      await cleanupIsolated();
      expect(await merchantFingerprint(), "merchant financial rows unchanged").toBe(merchantBefore);
    } finally {
      await sql.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("POS vs POS: concurrent full refunds refund the receipt exactly once", async () => {
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C);
      const results = await Promise.all([pos(sale, 2), pos(sale, 2, { device: 2 })]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      const loser = results.find((r) => !r.ok);
      expect(loser && !loser.ok ? loser.code : null).toBe("receipt_fully_refunded");
      const s = await assertConsistent(sale);
      expect(s.events).toHaveLength(1);
      expect(s.refunded).toBe(sale.gross);
    }
  }, 120_000);

  it("partial vs partial: concurrent partials never exceed the remaining balance", async () => {
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C, { qty: 3, unit: 3337 }); // 10.011 TND, odd mils
      const results = await Promise.all([
        pos(sale, 1), pos(sale, 1, { device: 2 }), pos(sale, 1), pos(sale, 1, { device: 2 }),
      ]);
      expect(results.filter((r) => r.ok)).toHaveLength(3);
      const s = await assertConsistent(sale);
      expect(s.events).toHaveLength(3);
      expect(s.refunded).toBe(sale.gross);
      expect(s.status).toBe("refunded");
    }
  }, 120_000);

  it("full vs partial: exactly one wins and the receipt stays consistent", async () => {
    const outcomes = new Set<string>();
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C);
      const [full, partial] = await Promise.all([pos(sale, 2), pos(sale, 1, { device: 2 })]);
      expect([full.ok, partial.ok].filter(Boolean)).toHaveLength(1);
      const s = await assertConsistent(sale);
      expect(s.events).toHaveLength(1);
      expect(s.refunded).toBe(full.ok ? sale.gross : sale.gross / 2);
      outcomes.add(full.ok ? "full-first" : "partial-first");
    }
    expect(outcomes.size).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("POS vs Admin on version 2: admin amount-only is rejected deterministically in every order", async () => {
    // POS commits first (the interleaving that used to answer receipt_fully_refunded).
    const posFirst = await ingest(C);
    expect((await pos(posFirst, 2)).ok).toBe(true);
    const lateAdmin = await admin(posFirst, posFirst.gross);
    expect(lateAdmin.ok).toBe(false);
    if (!lateAdmin.ok) expect(lateAdmin.code).toBe("version2_amount_only_unsupported");
    expect((await assertConsistent(posFirst)).events).toHaveLength(1);

    // Admin first, then POS.
    const adminFirst = await ingest(C);
    const early = await admin(adminFirst, 7000);
    expect(!early.ok && early.code).toBe("version2_amount_only_unsupported");
    expect((await pos(adminFirst, 2)).ok).toBe(true);
    expect((await assertConsistent(adminFirst)).events).toHaveLength(1);

    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C);
      const [p, a] = await Promise.all([pos(sale, 2), admin(sale, sale.gross)]);
      expect(p.ok).toBe(true);
      expect(a.ok).toBe(false);
      if (!a.ok) expect(a.code).toBe("version2_amount_only_unsupported");
      const s = await assertConsistent(sale);
      expect(s.events).toHaveLength(1);
    }
  }, 120_000);

  it("POS vs Admin on a legacy receipt: never more than the original amount", async () => {
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C, { version: null });
      const [p, a] = await Promise.all([pos(sale, 2), admin(sale, sale.gross)]);
      expect([p.ok, a.ok].filter(Boolean)).toHaveLength(1);
      const s = await assertConsistent(sale);
      expect(s.events).toHaveLength(1);
      expect(s.refunded).toBe(sale.gross);
    }
  }, 120_000);

  it("Admin vs Admin partial amounts: exactly the amounts that fit are accepted", async () => {
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C, { version: null }); // 14.000 TND
      const results = await Promise.all([admin(sale, 6000), admin(sale, 6000), admin(sale, 6000)]);
      expect(results.filter((r) => r.ok)).toHaveLength(2);
      const loser = results.find((r) => !r.ok);
      expect(loser && !loser.ok ? loser.code : null).toBe("refund_exceeds_remaining");
      const s = await assertConsistent(sale);
      expect(s.refunded).toBe(12000);
      expect(s.status).toBe("partial_refund");
    }
  }, 120_000);

  it("duplicate requests and retries are idempotent (POS and Admin)", async () => {
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C);
      const key = randomUUID();
      const same = await Promise.all([1, 2, 3, 4, 5].map((n) => pos(sale, 1, { key, device: n % 2 === 0 ? 2 : 1 })));
      expect(same.every((r) => r.ok)).toBe(true);
      const retry = await pos(sale, 1, { key });
      expect(retry.ok && retry.replayed).toBe(true);
      expect((await assertConsistent(sale)).events).toHaveLength(1);

      const conflictKey = randomUUID();
      const sale2 = await ingest(C);
      const mixed = await Promise.all([pos(sale2, 1, { key: conflictKey }), pos(sale2, 2, { key: conflictKey, device: 2 })]);
      const s2 = await assertConsistent(sale2);
      expect(s2.events.length).toBeLessThanOrEqual(1);
      for (const r of mixed) if (!r.ok) expect(r.code).toBe("idempotency_conflict");

      const legacy = await ingest(C, { version: null });
      const adminKey = randomUUID();
      const adminSame = await Promise.all([1, 2, 3, 4].map(() => admin(legacy, 5000, adminKey)));
      expect(adminSame.every((r) => r.ok)).toBe(true);
      const sl = await assertConsistent(legacy);
      expect(sl.events).toHaveLength(1);
      expect(sl.refunded).toBe(5000);
    }
  }, 180_000);

  it("unauthorized concurrent requests never write and never exhaust the receipt", async () => {
    for (let i = 0; i < ITER; i++) {
      const sale = await ingest(C);
      const partialOnly = ["refunds.partial"];
      const results = await Promise.all([
        pos(sale, 1, { permissions: partialOnly }),
        pos(sale, 1, { device: 2, permissions: partialOnly }),
        pos(sale, 1, { permissions: [] }),
        pos(sale, 2, { device: 2, grantOrg: ORG_D }),
      ]);
      const [a, b, none, wrongOrg] = results;
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      const deniedPartial = [a, b].find((r) => !r.ok);
      expect(deniedPartial && !deniedPartial.ok ? deniedPartial.code : null).toBe("PERMISSION_DENIED");
      expect(!none.ok && none.code).toBe("PERMISSION_DENIED");
      expect(!wrongOrg.ok && wrongOrg.code).toBe("GRANT_WRONG_ORG");
      const s = await assertConsistent(sale);
      expect(s.events).toHaveLength(1);
      expect(s.refunded).toBe(sale.gross / 2);
      expect(s.status).toBe("partial_refund");
    }
  }, 120_000);

  it("a failing transaction leaves no partial financial records", async () => {
    const sale = await ingest(C);
    const legacy = await ingest(C, { version: null });
    const paymentsBefore = await sql`SELECT id, method, amount_cents FROM pos_sale_payments WHERE org_id = ${ORG_C}::uuid ORDER BY id`;
    const ids = [sale.receiptId, legacy.receiptId];
    for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    // Fail the receipt status update — the LAST write of a refund, after its event insert.
    await sql.unsafe(`CREATE FUNCTION rc1_fail_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'rc1 forced failure'; END $$`);
    await sql.unsafe(`CREATE TRIGGER rc1_fail_trg BEFORE UPDATE ON pos_receipts FOR EACH ROW
      WHEN (OLD.id IN ('${ids[0]}'::uuid, '${ids[1]}'::uuid)) EXECUTE FUNCTION rc1_fail_update()`);
    try {
      await expect(pos(sale, 2)).rejects.toThrow();
      const both = await Promise.allSettled([pos(sale, 1), pos(sale, 1, { device: 2 })]);
      expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
      await expect(admin(legacy, 5000)).rejects.toThrow();
    } finally {
      await dropFailTrigger();
    }
    for (const s of [sale, legacy]) {
      const st = await assertConsistent(s);
      expect(st.events).toHaveLength(0);
      expect(st.status).toBe("active");
    }
    const paymentsAfter = await sql`SELECT id, method, amount_cents FROM pos_sale_payments WHERE org_id = ${ORG_C}::uuid ORDER BY id`;
    expect(paymentsAfter).toEqual(paymentsBefore);
    // The same refund succeeds once the failure is gone.
    expect((await pos(sale, 2)).ok).toBe(true);
    expect((await assertConsistent(sale)).refunded).toBe(sale.gross);
  }, 120_000);

  it("currency: two- and three-decimal receipts allocate exactly under concurrency", async () => {
    for (let i = 0; i < ITER; i++) {
      for (const [org, unit] of [[D, 667], [C, 3337]] as const) {
        const sale = await ingest(org, { qty: 3, unit });
        const results = await Promise.all([pos(sale, 1), pos(sale, 1, { device: 2 }), pos(sale, 1)]);
        expect(results.every((r) => r.ok)).toBe(true);
        const s = await assertConsistent(sale);
        expect(s.refunded).toBe(sale.gross);
        expect(s.refundedTax).toBe(sale.tax);
        const amounts = s.events.map((e) => e.amount).sort((x, y) => x - y);
        expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
        const [cur] = await sql<{ c: string }[]>`SELECT currency c FROM pos_receipts WHERE id = ${sale.receiptId}::uuid`;
        expect(cur.c).toBe(org.currency);
      }
    }
  }, 180_000);

  it("payment change vs refund: no payment change lands on a refunded receipt", async () => {
    // Deterministic interleaving: a refund holds the receipt row lock and
    // commits the refunded status while the payment change is in flight.
    const sale = await ingest(C, { method: "card" });
    let change: Promise<Awaited<ReturnType<typeof changeReceiptPayment>>> | null = null;
    let settledEarly = false;
    await sql.begin(async (tx) => {
      await tx`SELECT id FROM pos_receipts WHERE id = ${sale.receiptId}::uuid FOR UPDATE`;
      change = changeReceiptPayment({
        receiptId: sale.receiptId, newPaymentMethod: "cash", reason: "rc1", idempotencyKey: randomUUID(), adminUserId: "rc1-admin",
      });
      void change.then(() => { settledEarly = true; }, () => { settledEarly = true; });
      await new Promise((r) => setTimeout(r, 400));
      expect(settledEarly, "payment change waits for the receipt lock").toBe(false);
      await tx`UPDATE pos_receipts SET status = 'refunded' WHERE id = ${sale.receiptId}::uuid`;
    });
    const res = await change!;
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("receipt_refunded");
    const [pay] = await sql<{ method: string }[]>`SELECT method FROM pos_sale_payments WHERE org_id = ${ORG_C}::uuid AND local_receipt_id = (SELECT local_receipt_id FROM pos_receipts WHERE id = ${sale.receiptId}::uuid)`;
    expect(pay.method).toBe("card");
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int n FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type = 'payment_changed'`;
    expect(n).toBe(0);
    await sql`UPDATE pos_receipts SET status = 'active' WHERE id = ${sale.receiptId}::uuid`; // isolated fixture only

    // Concurrent real refunds and payment changes: the event chain stays consistent.
    for (let i = 0; i < ITER; i++) {
      const s = await ingest(C, { method: "card" });
      const results = await Promise.all([
        changeReceiptPayment({ receiptId: s.receiptId, newPaymentMethod: "cash", reason: "rc1", idempotencyKey: randomUUID(), adminUserId: "rc1-admin" }),
        changeReceiptPayment({ receiptId: s.receiptId, newPaymentMethod: "voucher", reason: "rc1", idempotencyKey: randomUUID(), adminUserId: "rc1-admin" }),
        pos(s, 2, { device: 2 }),
      ]);
      const refund = results[2];
      const st = await assertConsistent(s);
      const changes = await sql<{ prev: string; next: string }[]>`
        SELECT payload->>'previousMethod' prev, payload->>'newMethod' next FROM pos_receipt_events
        WHERE receipt_id = ${s.receiptId}::uuid AND event_type = 'payment_changed' ORDER BY id
      `;
      const [pm] = await sql<{ method: string }[]>`SELECT method FROM pos_sale_payments WHERE org_id = ${ORG_C}::uuid AND local_receipt_id = (SELECT local_receipt_id FROM pos_receipts WHERE id = ${s.receiptId}::uuid)`;
      // Every accepted change starts from the method the previous one left.
      const starts = new Set(changes.map((c) => c.prev));
      const ends = new Set(changes.map((c) => c.next));
      expect(changes.filter((c) => c.prev === "card")).toHaveLength(changes.length ? 1 : 0);
      for (const c of changes) if (c.prev !== "card") expect(ends.has(c.prev)).toBe(true);
      if (changes.length) expect([...ends].filter((m) => !starts.has(m))).toEqual([pm.method]);
      else expect(pm.method).toBe("card");
      expect(refund.ok).toBe(true);
      expect(st.status).toBe("refunded");
    }
  }, 180_000);
});
