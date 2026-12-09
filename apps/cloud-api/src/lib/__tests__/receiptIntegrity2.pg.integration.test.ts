import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PosSyncService } from "../../posSync/PosSyncService.js";
import { validateSyncBatchRequest } from "../../posSync/validateSyncBatch.js";
import { changeReceiptPayment } from "../receiptMutationService.js";

/**
 * Wave 1 group D against PostgreSQL:
 * - RECEIPT.IMMUTABILITY.DB.2 (migration 055): a completed sale (receipt or
 *   payment) cannot be deleted or truncated by any role, also not by the
 *   cascade of a removed device or organization, unless the database itself is
 *   declared disposable (database-level setting; a session SET does not count).
 * - PAYMENT.METHOD.IMMUTABILITY.1 (regression lock, no code change): a sync
 *   replay never reverts an audited payment-method correction, never changes a
 *   recorded method and never unlinks a payment from its receipt.
 *
 * The isolated test database is declared disposable (DB.TEST.SAFETY.1), so the
 * "not disposable" state is simulated inside rolled-back transactions with
 * ALTER DATABASE ... RESET (transactional, invisible to other sessions).
 *
 * DATABASE_URL         = caisty_app (as the API connects)
 * FIXTURE_DATABASE_URL = bootstrap superuser (fixtures, owner probes via SET ROLE)
 * Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG = "0e1d0001-aaaa-4aa1-8a01-00000e1d0a01";
const CUST = "0e1d0003-aaaa-4aa1-8a01-00000e1d0a01";
const LIC = "0e1d0005-aaaa-4aa1-8a01-00000e1d0a01";
const DEV = "0e1d0007-aaaa-4aa1-8a01-00000e1d0a01";
const KEY = "SYNT-W1D-A";

const RETAINED = /receipt immutability: pos_(receipts|sale_payments) rows cannot be deleted/;
const DENIED = /permission denied/;

type Sale = { receiptId: string; localReceiptId: string; soldAt: string };

describe.skipIf(!LIVE)("Wave 1 D: receipt retention (055) and payment method immutability", () => {
  let fixture: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;
  let fixtureReady = false;
  let merchantBefore = "";
  let dbName = "";
  const sync = new PosSyncService();
  let seq = 0;

  async function merchantFingerprint(): Promise<string> {
    const rows = await fixture<{ t: string; n: string; h: string }[]>`
      SELECT 'receipts' t, count(*)::text n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), '')) h
        FROM pos_receipts x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'payments', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_sale_payments x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'original_lines', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_original_lines x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'events', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_events x WHERE x.org_id <> ${ORG}::uuid
    `;
    return rows.map((r) => `${r.t}:${r.n}:${r.h}`).join("|");
  }

  async function cleanup() {
    for (const table of ["pos_sale_payments", "pos_order_lines", "pos_receipts", "pos_orders", "pos_sync_events", "pos_sync_batches", "idempotency_keys", "devices"]) {
      await fixture.unsafe(`DELETE FROM ${table} WHERE org_id = $1::uuid`, [ORG]);
    }
    await fixture`DELETE FROM licenses WHERE id = ${LIC}`;
    await fixture`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await fixture`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await fixture`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

  function receiptEvent(localReceiptId: string, soldAt: string, gross: number) {
    const tax = Math.round((gross * 1900) / 11900);
    return {
      eventId: randomUUID(),
      type: "receipt",
      payload: {
        localReceiptId, localOrderId: `ord-${localReceiptId}`, netCents: gross - tax, taxCents: tax, grossCents: gross,
        currency: "EUR", soldAt, fiscalStatus: "pending", financialCalculationVersion: 2,
        originalLines: [{
          lineIndex: 0, originalLineId: `${localReceiptId}-l0`, sku: "p_w1d", productName: "W1D Item", quantity: 1,
          unitPriceCents: gross, preDiscountGrossCents: gross, itemDiscountCents: 0, cartDiscountCents: 0,
          finalGrossCents: gross, taxCents: tax, netCents: gross - tax, taxRateBps: 1900,
        }],
      },
    };
  }

  function paymentEvent(p: { localPaymentId: string; localOrderId: string; localReceiptId?: string; method: string; amount: number; paidAt: string }) {
    return {
      eventId: randomUUID(),
      type: "payment",
      payload: {
        localPaymentId: p.localPaymentId, localOrderId: p.localOrderId,
        ...(p.localReceiptId ? { localReceiptId: p.localReceiptId } : {}),
        method: p.method, amountCents: p.amount, currency: "EUR", paidAt: p.paidAt,
      },
    };
  }

  async function syncEvents(events: unknown[]) {
    const batchId = randomUUID();
    const validated = validateSyncBatchRequest({ deviceId: DEV, licenseKey: KEY, batch: { batchId, sequence: 1 }, events });
    if (!validated.ok) throw new Error(`invalid batch: ${JSON.stringify(validated)}`);
    const result = await sync.processBatch(validated.request, { orgId: ORG, customerId: CUST, deviceId: DEV, licenseId: LIC });
    expect((result as { failed?: unknown[] }).failed ?? []).toEqual([]);
    return result as { accepted: string[]; duplicate: string[] };
  }

  /** A sale exactly as the POS sends it (receipt + payment, fresh sync event ids). */
  async function sell(method = "cash", existing?: Sale): Promise<Sale> {
    const localReceiptId = existing?.localReceiptId ?? `w1d-rcpt-${Date.now()}-${++seq}`;
    const soldAt = existing?.soldAt ?? new Date().toISOString();
    await syncEvents([
      receiptEvent(localReceiptId, soldAt, 700),
      paymentEvent({ localPaymentId: `${localReceiptId}-pay`, localOrderId: `ord-${localReceiptId}`, localReceiptId, method, amount: 700, paidAt: soldAt }),
    ]);
    const [row] = await fixture<{ id: string }[]>`
      SELECT id FROM pos_receipts WHERE org_id = ${ORG}::uuid AND local_receipt_id = ${localReceiptId}`;
    expect(row, "sale stored").toBeTruthy();
    return { receiptId: row.id, localReceiptId, soldAt };
  }

  async function payment(localPaymentId: string) {
    const rows = await fixture<{ method: string; amount_cents: number; local_receipt_id: string | null; local_order_id: string | null }[]>`
      SELECT method, amount_cents, local_receipt_id, local_order_id FROM pos_sale_payments
      WHERE org_id = ${ORG}::uuid AND local_payment_id = ${localPaymentId}`;
    expect(rows.length, "exactly one payment row").toBe(1);
    return rows[0];
  }

  /**
   * Runs `statement` in a rolled-back transaction; returns the error (or null).
   * `notDisposable` simulates staging / production (database not declared disposable).
   */
  async function attempt(
    conn: ReturnType<typeof postgres>,
    statement: string,
    params: unknown[] = [],
    opts: { role?: string; notDisposable?: boolean; sessionOverride?: boolean } = {},
  ) {
    try {
      await conn.begin(async (tx) => {
        if (opts.notDisposable) await tx.unsafe(`ALTER DATABASE "${dbName}" RESET caisty.disposable_test_db`);
        if (opts.sessionOverride) await tx.unsafe("SET LOCAL caisty.disposable_test_db = 'on'");
        if (opts.role) await tx.unsafe(`SET LOCAL ROLE ${opts.role}`);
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
    fixture = postgres(fixtureUrl, { max: 2, connect_timeout: 8, onnotice: () => {} });
    fixtureReady = true;
    app = postgres(appUrl, { max: 1, connect_timeout: 8, onnotice: () => {} });
    const [role] = await app<{ r: string }[]>`SELECT current_user AS r`;
    expect(role.r, "the API role").toBe("caisty_app");
    const [state] = await fixture<{ db: string; triggers: number; disposable: boolean }[]>`
      SELECT current_database() AS db,
             (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('trg_pos_receipts_no_delete', 'trg_pos_sale_payments_no_delete')) AS triggers,
             receipt_retention_disposable_db() AS disposable`;
    expect(state.triggers, "migration 055 applied").toBe(2);
    expect(state.disposable, "isolated test database declared disposable").toBe(true);
    dbName = state.db;
    await cleanup();
    merchantBefore = await merchantFingerprint();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'W1D A', 'w1d-a')`;
    await fixture`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'W1D A', 'w1d.a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await fixture`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}, ${CUST}, ${KEY}, 'pro', 4, 'active')`;
    await fixture`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'W1D K1', 'pos', 'active', ${LIC})`;
    await fixture`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'W1D A', 'EUR', 'DE')`;
  }, 60_000);

  afterAll(async () => {
    try {
      if (fixtureReady) {
        // Allowed only because the isolated database is declared disposable.
        await cleanup();
        const [left] = await fixture<{ n: number }[]>`
          SELECT (SELECT count(*) FROM pos_receipts WHERE org_id = ${ORG}::uuid)
               + (SELECT count(*) FROM pos_sale_payments WHERE org_id = ${ORG}::uuid) AS n`;
        expect(Number(left.n), "fixture cleanup on the disposable database").toBe(0);
        expect(await merchantFingerprint(), "merchant rows unchanged").toBe(merchantBefore);
      }
    } finally {
      await app?.end({ timeout: 2 }).catch(() => undefined);
      await fixture?.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("055: receipts and payments cannot be deleted or truncated by any role on a non-disposable database", async () => {
    const sale = await sell();
    const receiptDelete = "DELETE FROM pos_receipts WHERE id = $1::uuid";
    const paymentDelete = "DELETE FROM pos_sale_payments WHERE local_receipt_id = $1";
    expect(await attempt(app, receiptDelete, [sale.receiptId])).toMatchObject({ message: expect.stringMatching(DENIED) });
    expect(await attempt(app, paymentDelete, [sale.localReceiptId])).toMatchObject({ message: expect.stringMatching(DENIED) });
    for (const role of ["caisty_owner", undefined]) {
      for (const [statement, param] of [[receiptDelete, sale.receiptId], [paymentDelete, sale.localReceiptId]] as const) {
        const err = await attempt(fixture, statement, [param], { role, notDisposable: true });
        expect(err, `${role ?? "superuser"}: ${statement}`).toMatchObject({ code: "42501", message: expect.stringMatching(RETAINED) });
      }
      for (const table of ["pos_receipts", "pos_sale_payments"]) {
        const err = await attempt(fixture, `TRUNCATE ${table} CASCADE`, [], { role, notDisposable: true });
        expect(err, `${role ?? "superuser"}: truncate ${table}`).toMatchObject({ code: "42501", message: expect.stringMatching(/TRUNCATE rejected/) });
      }
    }
  });

  it("055: the cascade of a removed device or organization (e.g. an unconditional seed delete) is refused", async () => {
    await sell();
    for (const statement of ["DELETE FROM devices WHERE id = $1::uuid", "DELETE FROM orgs WHERE id = $1::uuid"]) {
      const id = statement.includes("devices") ? DEV : ORG;
      for (const role of ["caisty_owner", undefined]) {
        const err = await attempt(fixture, statement, [id], { role, notDisposable: true });
        expect(err, `${role ?? "superuser"}: ${statement}`).toMatchObject({ code: "42501", message: expect.stringMatching(RETAINED) });
      }
    }
  });

  it("055: a session-level SET cannot declare the database disposable", async () => {
    const sale = await sell();
    const err = await attempt(fixture, "DELETE FROM pos_receipts WHERE id = $1::uuid", [sale.receiptId], {
      notDisposable: true,
      sessionOverride: true,
    });
    expect(err).toMatchObject({ code: "42501", message: expect.stringMatching(RETAINED) });
  });

  it("055: on the declared disposable database fixture cleanup may delete (rolled back here)", async () => {
    const sale = await sell();
    expect(await attempt(fixture, "DELETE FROM pos_receipts WHERE id = $1::uuid", [sale.receiptId])).toBeNull();
  });

  it("PAYMENT.METHOD.IMMUTABILITY.1: a replayed sale (new sync event ids) does not revert an audited method correction", async () => {
    const sale = await sell("cash");
    const changed = await changeReceiptPayment({
      receiptId: sale.receiptId,
      newPaymentMethod: "card",
      reason: "Customer paid by card",
      idempotencyKey: randomUUID(),
      adminUserId: randomUUID(),
    });
    expect(changed.ok, JSON.stringify(changed)).toBe(true);
    expect((await payment(`${sale.localReceiptId}-pay`)).method).toBe("card");

    // The register still holds "cash" locally and resends / rebuilds the sale.
    await sell("cash", sale);
    const after = await payment(`${sale.localReceiptId}-pay`);
    expect(after).toEqual({ method: "card", amount_cents: 700, local_receipt_id: sale.localReceiptId, local_order_id: `ord-${sale.localReceiptId}` });
    const events = await fixture<{ event_type: string }[]>`
      SELECT event_type FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND event_type = 'payment_changed'`;
    expect(events.length).toBe(1);
  });

  it("PAYMENT.METHOD.IMMUTABILITY.1: a payment replay under a new sync event id is a duplicate and changes nothing", async () => {
    // Observed PostgreSQL behaviour: the INSERT conflict aborts the payment
    // transaction, the event is answered "duplicate" and not recorded, so the
    // merge/update branch in PosSyncService.upsertPayment is never reached. This
    // locks in that no replay can change a recorded method or unlink a payment.
    const sale = await sell("cash");
    const unknownSale = await sell("unknown");
    const orderId = `w1d-prov-${Date.now()}`;
    const salePay = `${sale.localReceiptId}-pay`;
    const unknownPay = `${unknownSale.localReceiptId}-pay`;
    const settle = `${orderId}-settle`;
    const paidAt = new Date().toISOString();
    await syncEvents([paymentEvent({ localPaymentId: settle, localOrderId: orderId, method: "cash", amount: 1200, paidAt })]);

    const replays = [
      // Sale payment, card instead of cash, without its receipt link.
      paymentEvent({ localPaymentId: salePay, localOrderId: `ord-${sale.localReceiptId}`, method: "card", amount: 700, paidAt: sale.soldAt }),
      // Sale payment recorded as "unknown".
      paymentEvent({ localPaymentId: unknownPay, localOrderId: `ord-${unknownSale.localReceiptId}`, localReceiptId: unknownSale.localReceiptId, method: "card", amount: 700, paidAt: unknownSale.soldAt }),
      // Provider-order settlement (no receipt).
      paymentEvent({ localPaymentId: settle, localOrderId: orderId, method: "card", amount: 1200, paidAt }),
    ];
    const result = await syncEvents(replays);
    expect(result.accepted).toEqual([]);
    expect([...result.duplicate].sort()).toEqual(replays.map((e) => e.eventId).sort());

    expect(await payment(salePay)).toEqual({
      method: "cash", amount_cents: 700, local_receipt_id: sale.localReceiptId, local_order_id: `ord-${sale.localReceiptId}`,
    });
    expect((await payment(unknownPay)).method).toBe("unknown");
    expect((await payment(settle)).method).toBe("cash");
  });
});
