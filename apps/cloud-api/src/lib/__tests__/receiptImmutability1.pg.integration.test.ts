import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PosSyncService } from "../../posSync/PosSyncService.js";
import { validateSyncBatchRequest } from "../../posSync/validateSyncBatch.js";
import { executePosLineRefund } from "../posRefundService.js";
import { changeReceiptPayment } from "../receiptMutationService.js";

/**
 * RECEIPT.IMMUTABILITY.DB.1 — migration 054 against PostgreSQL. Every legitimate
 * write path of the API still works as caisty_app (sale insert, duplicate
 * replay, partial/full refund status, payment method correction, presentation
 * timestamp); every change of a financial / identity column or of an
 * append-only row fails as caisty_app (grants) and as the owner and the
 * bootstrap superuser (triggers, SQLSTATE 42501, "receipt immutability:").
 * Synthetic organizations only; merchant rows are fingerprinted before/after.
 *
 * DATABASE_URL         = caisty_app (as the API connects)
 * FIXTURE_DATABASE_URL = bootstrap superuser (fixtures, owner probes via SET ROLE)
 * Skipped unless CAISTY_PG_INTEGRATION=1. Refuses the shared staging host.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG = "0e1a0001-aaaa-4aa1-8a01-00000e1a0a01";
const CUST = "0e1a0003-aaaa-4aa1-8a01-00000e1a0a01";
const LIC = "0e1a0005-aaaa-4aa1-8a01-00000e1a0a01";
const DEV = "0e1a0007-aaaa-4aa1-8a01-00000e1a0a01";
const EMP = "0e1a0009-aaaa-4aa1-8a01-00000e1a0a01";
const KEY = "SYNT-RIM1-A";

const IMMUTABLE = /receipt immutability: /;
const DENIED = /permission denied/;

type Sale = { receiptId: string; localReceiptId: string; soldAt: string; batchId: string };

describe.skipIf(!LIVE)("RECEIPT.IMMUTABILITY.DB.1 against PostgreSQL (054)", () => {
  let fixture: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;
  let fixtureReady = false;
  let merchantBefore = "";
  const sync = new PosSyncService();
  let seq = 0;

  async function merchantFingerprint(): Promise<string> {
    const rows = await fixture<{ t: string; n: string; h: string }[]>`
      SELECT 'receipts' t, count(*)::text n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), '')) h
        FROM pos_receipts x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'original_lines', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_original_lines x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'payments', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_sale_payments x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'events', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_events x WHERE x.org_id <> ${ORG}::uuid
    `;
    return rows.map((r) => `${r.t}:${r.n}:${r.h}`).join("|");
  }

  async function cleanup() {
    // Events / original lines go by the pos_receipts cascade (allowed by 054).
    for (const table of ["pos_sale_payments", "pos_order_lines", "pos_receipts", "pos_orders", "pos_sync_events", "pos_sync_batches", "idempotency_keys", "devices", "employees"]) {
      await fixture.unsafe(`DELETE FROM ${table} WHERE org_id = $1::uuid`, [ORG]);
    }
    await fixture`DELETE FROM licenses WHERE id = ${LIC}`;
    await fixture`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await fixture`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await fixture`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

  function salePayload(localReceiptId: string, soldAt: string, opts: { qty?: number; paidAt?: string } = {}) {
    const qty = opts.qty ?? 2;
    const gross = 700 * qty;
    const tax = Math.round((gross * 1900) / 11900);
    return [
      {
        eventId: randomUUID(),
        type: "receipt",
        payload: {
          localReceiptId, localOrderId: `ord-${localReceiptId}`, netCents: gross - tax, taxCents: tax, grossCents: gross,
          currency: "EUR", soldAt, fiscalStatus: "pending", financialCalculationVersion: 2,
          originalLines: [{
            lineIndex: 0, originalLineId: `${localReceiptId}-l0`, sku: "p_rim1", productName: "RIM1 Item", quantity: qty,
            unitPriceCents: 700, preDiscountGrossCents: gross, itemDiscountCents: 0, cartDiscountCents: 0,
            finalGrossCents: gross, taxCents: tax, netCents: gross - tax, taxRateBps: 1900,
          }],
        },
      },
      {
        eventId: randomUUID(),
        type: "payment",
        payload: {
          localPaymentId: `${localReceiptId}-pay`, localOrderId: `ord-${localReceiptId}`, localReceiptId,
          method: "cash", amountCents: gross, currency: "EUR", paidAt: opts.paidAt ?? soldAt,
        },
      },
    ];
  }

  async function syncEvents(events: unknown[]) {
    const batchId = randomUUID();
    const validated = validateSyncBatchRequest({ deviceId: DEV, licenseKey: KEY, batch: { batchId, sequence: 1 }, events });
    if (!validated.ok) throw new Error(`invalid batch: ${JSON.stringify(validated)}`);
    const result = await sync.processBatch(validated.request, { orgId: ORG, customerId: CUST, deviceId: DEV, licenseId: LIC });
    return { result: result as { failed?: unknown[] }, batchId };
  }

  async function sell(opts: { qty?: number } = {}): Promise<Sale> {
    const localReceiptId = `rim1-rcpt-${Date.now()}-${++seq}`;
    const soldAt = new Date().toISOString();
    const { result } = await syncEvents(salePayload(localReceiptId, soldAt, opts));
    expect(result.failed ?? []).toEqual([]);
    const [row] = await fixture<{ id: string; sync_batch_id: string }[]>`
      SELECT id, sync_batch_id FROM pos_receipts WHERE org_id = ${ORG}::uuid AND local_receipt_id = ${localReceiptId}`;
    expect(row, "sale stored").toBeTruthy();
    return { receiptId: row.id, localReceiptId, soldAt, batchId: row.sync_batch_id };
  }

  async function receiptRow(id: string) {
    const [row] = await fixture<Record<string, unknown>[]>`
      SELECT gross_cents, net_cents, tax_cents, currency, sold_at, status, financial_calculation_version, receipt_number
      FROM pos_receipts WHERE id = ${id}::uuid`;
    return row;
  }

  /** Runs `statement` in a rolled-back transaction; returns the error (or null). */
  async function attempt(conn: ReturnType<typeof postgres>, statement: string, params: unknown[] = [], role?: string) {
    try {
      await conn.begin(async (tx) => {
        if (role) await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await tx.unsafe(statement, params as never[]);
        throw Object.assign(new Error("__rollback__"), { code: "ROLLBACK" });
      });
    } catch (err) {
      const e = err as { message: string; code?: string };
      return e.message === "__rollback__" ? null : { message: e.message, code: e.code };
    }
    return null;
  }

  beforeAll(async () => {
    const appUrl = process.env.DATABASE_URL || "";
    const fixtureUrl = process.env.FIXTURE_DATABASE_URL || "";
    if (!appUrl || !fixtureUrl) throw new Error("DATABASE_URL and FIXTURE_DATABASE_URL are required");
    for (const url of [appUrl, fixtureUrl]) {
      if (/@caisty-postgres[:/]/.test(url)) throw new Error("Refusing the shared staging database host");
    }
    fixture = postgres(fixtureUrl, { max: 2, connect_timeout: 8, onnotice: () => {} });
    fixtureReady = true;
    app = postgres(appUrl, { max: 1, connect_timeout: 8, onnotice: () => {} });
    const [role] = await app<{ r: string }[]>`SELECT current_user AS r`;
    expect(role.r, "the API role").toBe("caisty_app");
    const [t] = await fixture<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_trigger WHERE tgname = 'trg_pos_receipts_immutable' AND NOT tgisinternal`;
    expect(t.n, "migration 054 applied").toBe(1);
    await cleanup();
    merchantBefore = await merchantFingerprint();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'RIM1 A', 'rim1-a')`;
    await fixture`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'RIM1 A', 'rim1.a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await fixture`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}, ${CUST}, ${KEY}, 'pro', 4, 'active')`;
    await fixture`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'RIM1 K1', 'pos', 'active', ${LIC})`;
    await fixture`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'RIM1 A', 'EUR', 'DE')`;
    await fixture`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${EMP}::uuid, ${ORG}::uuid, 'Rim Manager', 'MANAGER', 'active')`;
  }, 60_000);

  afterAll(async () => {
    try {
      if (fixtureReady) {
        await cleanup();
        const [left] = await fixture<{ n: number }[]>`
          SELECT (SELECT count(*) FROM pos_receipt_events WHERE org_id = ${ORG}::uuid)
               + (SELECT count(*) FROM pos_receipt_original_lines WHERE org_id = ${ORG}::uuid) AS n`;
        expect(Number(left.n), "cascade removed the synthetic events and lines").toBe(0);
        expect(await merchantFingerprint(), "merchant rows unchanged").toBe(merchantBefore);
      }
    } finally {
      await app?.end({ timeout: 2 }).catch(() => undefined);
      await fixture?.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("sale insert and duplicate replay (receipt + payment) still work as caisty_app; amounts and paid_at stay", async () => {
    const sale = await sell();
    const before = await receiptRow(sale.receiptId);
    const [payBefore] = await fixture<{ amount_cents: number; paid_at: Date; method: string }[]>`
      SELECT amount_cents, paid_at, method FROM pos_sale_payments WHERE org_id = ${ORG}::uuid AND local_receipt_id = ${sale.localReceiptId}`;
    // Same sale resent (POS resends acked events); the payment carries a later paidAt.
    const later = new Date(Date.parse(sale.soldAt) + 60_000).toISOString();
    const { result } = await syncEvents(salePayload(sale.localReceiptId, sale.soldAt, { paidAt: later }));
    expect(result.failed ?? []).toEqual([]);
    expect(await receiptRow(sale.receiptId)).toEqual(before);
    const [payAfter] = await fixture<{ amount_cents: number; paid_at: Date; method: string }[]>`
      SELECT amount_cents, paid_at, method FROM pos_sale_payments WHERE org_id = ${ORG}::uuid AND local_receipt_id = ${sale.localReceiptId}`;
    expect(payAfter).toEqual(payBefore);
  });

  it("partial then full refund move the status active → partial_refund → refunded; amounts unchanged", async () => {
    const sale = await sell({ qty: 2 });
    const original = await receiptRow(sale.receiptId);
    const refund = (qty: number) =>
      executePosLineRefund({
        orgId: ORG,
        deviceId: DEV,
        receiptId: sale.receiptId,
        idempotencyKey: randomUUID(),
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
        lines: [{ lineIndex: 0, qty }],
        grant: { typ: "pos_refund_grant", scope: "refund.execute", customerId: CUST, orgId: ORG, deviceId: DEV } as never,
        employee: { employeeId: EMP, displayName: "Rim Manager", permissions: ["refunds.partial", "refunds.full"] } as never,
      });
    const first = await refund(1);
    expect(first.ok, JSON.stringify(first)).toBe(true);
    expect((await receiptRow(sale.receiptId)).status).toBe("partial_refund");
    const second = await refund(1);
    expect(second.ok, JSON.stringify(second)).toBe(true);
    const after = await receiptRow(sale.receiptId);
    expect(after.status).toBe("refunded");
    expect({ ...after, status: original.status }).toEqual(original);
    const events = await fixture<{ event_type: string }[]>`
      SELECT event_type FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid ORDER BY created_at`;
    expect(events.map((e) => e.event_type)).toEqual(["partial_refund", "refund"]);
  });

  it("payment method correction still works as caisty_app (method + updated_at only)", async () => {
    const sale = await sell({ qty: 1 });
    const result = await changeReceiptPayment({
      receiptId: sale.receiptId,
      newPaymentMethod: "card",
      reason: "Customer paid by card",
      idempotencyKey: randomUUID(),
      adminUserId: randomUUID(),
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const [pay] = await fixture<{ method: string; amount_cents: number }[]>`
      SELECT method, amount_cents FROM pos_sale_payments WHERE org_id = ${ORG}::uuid AND local_receipt_id = ${sale.localReceiptId}`;
    expect(pay).toEqual({ method: "card", amount_cents: 700 });
  });

  it("presentation timestamp and other granted columns are writable as caisty_app", async () => {
    const sale = await sell({ qty: 1 });
    expect(await attempt(app, "UPDATE pos_receipts SET updated_at = NOW() WHERE id = $1::uuid", [sale.receiptId])).toBeNull();
    expect(
      await attempt(app, "UPDATE pos_receipts SET status = status, fiscal_status = fiscal_status, local_order_id = local_order_id, receipt_number = receipt_number, sync_batch_id = sync_batch_id WHERE id = $1::uuid", [sale.receiptId]),
    ).toBeNull();
  });

  it("financial and identity changes are refused as caisty_app (column grants) and as owner / superuser (triggers)", async () => {
    const sale = await sell({ qty: 1 });
    const id = [sale.receiptId];
    const receiptProbes: [string, string][] = [
      ["gross_cents", "UPDATE pos_receipts SET gross_cents = gross_cents + 1 WHERE id = $1::uuid"],
      ["net_cents", "UPDATE pos_receipts SET net_cents = net_cents - 1 WHERE id = $1::uuid"],
      ["tax_cents", "UPDATE pos_receipts SET tax_cents = tax_cents + 1 WHERE id = $1::uuid"],
      ["currency", "UPDATE pos_receipts SET currency = 'USD' WHERE id = $1::uuid"],
      ["sold_at", "UPDATE pos_receipts SET sold_at = sold_at - interval '1 day' WHERE id = $1::uuid"],
      ["financial_calculation_version", "UPDATE pos_receipts SET financial_calculation_version = 1 WHERE id = $1::uuid"],
      ["local_receipt_id", "UPDATE pos_receipts SET local_receipt_id = local_receipt_id || '-x' WHERE id = $1::uuid"],
      ["created_at", "UPDATE pos_receipts SET created_at = NOW() - interval '1 day' WHERE id = $1::uuid"],
      ["device_id", "UPDATE pos_receipts SET device_id = gen_random_uuid() WHERE id = $1::uuid"],
      ["org_id", "UPDATE pos_receipts SET org_id = gen_random_uuid() WHERE id = $1::uuid"],
    ];
    for (const [column, statement] of receiptProbes) {
      expect(await attempt(app, statement, id), `app ${column}`).toMatchObject({ message: expect.stringMatching(DENIED) });
      for (const role of ["caisty_owner", undefined]) {
        const err = await attempt(fixture, statement, id, role);
        expect(err, `${role ?? "superuser"} ${column}`).toMatchObject({ code: "42501", message: expect.stringMatching(IMMUTABLE) });
        expect(err?.message).toContain(`pos_receipts.${column}`);
      }
    }
    // An assigned receipt number never changes (owner / superuser).
    await fixture`UPDATE pos_receipts SET receipt_number = 'RIM1-0001' WHERE id = ${sale.receiptId}::uuid AND receipt_number IS NULL`;
    expect(await attempt(fixture, "UPDATE pos_receipts SET receipt_number = 'RIM1-0002' WHERE id = $1::uuid", id, "caisty_owner"))
      .toMatchObject({ code: "42501", message: expect.stringMatching(/pos_receipts\.receipt_number/) });

    const paymentProbes: [string, string][] = [
      ["amount_cents", "UPDATE pos_sale_payments SET amount_cents = amount_cents + 1 WHERE local_receipt_id = $1"],
      ["currency", "UPDATE pos_sale_payments SET currency = 'USD' WHERE local_receipt_id = $1"],
      ["paid_at", "UPDATE pos_sale_payments SET paid_at = paid_at + interval '1 hour' WHERE local_receipt_id = $1"],
      ["local_payment_id", "UPDATE pos_sale_payments SET local_payment_id = local_payment_id || '-x' WHERE local_receipt_id = $1"],
    ];
    for (const [column, statement] of paymentProbes) {
      expect(await attempt(app, statement, [sale.localReceiptId]), `app payment ${column}`).toMatchObject({ message: expect.stringMatching(DENIED) });
      for (const role of ["caisty_owner", undefined]) {
        const err = await attempt(fixture, statement, [sale.localReceiptId], role);
        expect(err, `${role ?? "superuser"} payment ${column}`).toMatchObject({ code: "42501", message: expect.stringMatching(IMMUTABLE) });
        expect(err?.message).toContain(`pos_sale_payments.${column}`);
      }
    }
  });

  it("original lines and receipt events are append-only for every role", async () => {
    const sale = await sell({ qty: 2 });
    const refund = await executePosLineRefund({
      orgId: ORG, deviceId: DEV, receiptId: sale.receiptId, idempotencyKey: randomUUID(),
      reasonCode: "customer_request", refundPaymentMethod: "cash", lines: [{ lineIndex: 0, qty: 1 }],
      grant: { typ: "pos_refund_grant", scope: "refund.execute", customerId: CUST, orgId: ORG, deviceId: DEV } as never,
      employee: { employeeId: EMP, displayName: "Rim Manager", permissions: ["refunds.partial", "refunds.full"] } as never,
    });
    expect(refund.ok).toBe(true);
    const id = [sale.receiptId];
    const probes = [
      "UPDATE pos_receipt_original_lines SET final_gross_cents = final_gross_cents WHERE receipt_id = $1::uuid",
      "UPDATE pos_receipt_original_lines SET catalog_product_id = gen_random_uuid() WHERE receipt_id = $1::uuid",
      "DELETE FROM pos_receipt_original_lines WHERE receipt_id = $1::uuid",
      "UPDATE pos_receipt_events SET payload = '{}'::jsonb WHERE receipt_id = $1::uuid",
      "DELETE FROM pos_receipt_events WHERE receipt_id = $1::uuid",
    ];
    for (const statement of probes) {
      expect(await attempt(app, statement, id), `app: ${statement}`).toMatchObject({ message: expect.stringMatching(DENIED) });
      for (const role of ["caisty_owner", undefined]) {
        expect(await attempt(fixture, statement, id, role), `${role ?? "superuser"}: ${statement}`)
          .toMatchObject({ code: "42501", message: expect.stringMatching(/receipt immutability: pos_receipt_(original_lines|events) is append-only/) });
      }
    }
    for (const table of ["pos_receipt_original_lines", "pos_receipt_events"]) {
      expect(await attempt(fixture, `TRUNCATE ${table}`, [], "caisty_owner")).toMatchObject({ code: "42501", message: expect.stringMatching(/TRUNCATE rejected/) });
    }
  });

  it("a removed sync batch / customer reference may still be set to NULL by ON DELETE SET NULL", async () => {
    const sale = await sell({ qty: 1 });
    const eventId = randomUUID();
    await fixture`INSERT INTO pos_receipt_events (org_id, customer_id, device_id, receipt_id, event_id, event_type, occurred_at, payload, sync_batch_id)
      VALUES (${ORG}::uuid, ${CUST}::uuid, ${DEV}::uuid, ${sale.receiptId}::uuid, ${eventId}::uuid, 'printed', NOW(), '{"probe":true}'::jsonb, ${sale.batchId}::uuid)`;
    const [before] = await fixture<Record<string, unknown>[]>`SELECT * FROM pos_receipt_events WHERE event_id = ${eventId}::uuid`;
    await fixture`DELETE FROM pos_sync_events WHERE batch_id = ${sale.batchId}::uuid`.catch(() => undefined);
    await fixture`DELETE FROM pos_sync_batches WHERE id = ${sale.batchId}::uuid`;
    const [after] = await fixture<Record<string, unknown>[]>`SELECT * FROM pos_receipt_events WHERE event_id = ${eventId}::uuid`;
    expect(after.sync_batch_id).toBeNull();
    expect({ ...after, sync_batch_id: before.sync_batch_id }).toEqual(before);
    expect((await receiptRow(sale.receiptId)).gross_cents).toBe(700);
  });
});
