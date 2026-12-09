import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PosSyncService } from "../PosSyncService.js";
import { applyPaymentMethodCorrection } from "../paymentMethodCorrection.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";

/**
 * PROVIDER.PAYMENT.METHOD.SYNC.1 against PostgreSQL (054 + 055 applied):
 * a cash <-> card change of an already synced provider-order settlement
 * reaches Cloud only as an audited correction event; amount, currency,
 * paid_at, identity and receipt linkage never change; resending is a no-op.
 *
 * DATABASE_URL         = role under test (caisty_app: restricted run,
 *                        superuser: privileged run) — the API code path.
 * FIXTURE_DATABASE_URL = bootstrap superuser (fixtures, probes).
 * Skipped unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG = "0e1d0001-aaaa-4aa1-8a01-0000000a6201";
const CUST = "0e1d0003-aaaa-4aa1-8a01-0000000a6201";
const LIC = "0e1d0005-aaaa-4aa1-8a01-0000000a6201";
const DEV = "0e1d0007-aaaa-4aa1-8a01-0000000a6201";
const KEY = "SYNT-G2-PMC";
const AUTH = { orgId: ORG, customerId: CUST, deviceId: DEV, licenseId: LIC };
const AUDIT = "payment_method_corrected";

type BatchResult = {
  accepted: string[];
  duplicate: string[];
  failed: { eventId: string; code: string; error: string }[];
};

describe.skipIf(!LIVE)("PROVIDER.PAYMENT.METHOD.SYNC.1: audited provider payment method correction", () => {
  let fixture: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;
  let appRole = "";
  let fixtureReady = false;
  let othersBefore = "";
  const sync = new PosSyncService();
  let seq = 0;

  async function othersFingerprint(): Promise<string> {
    const rows = await fixture<{ t: string; n: string; h: string }[]>`
      SELECT 'payments' t, count(*)::text n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), '')) h
        FROM pos_sale_payments x WHERE x.org_id <> ${ORG}::uuid
      UNION ALL SELECT 'license_events', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM license_events x WHERE x.org_id <> ${ORG}
      UNION ALL SELECT 'orders', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_orders x WHERE x.org_id <> ${ORG}::uuid
    `;
    return rows.map((r) => `${r.t}:${r.n}:${r.h}`).join("|");
  }

  async function cleanup() {
    for (const table of ["pos_sale_payments", "pos_order_lines", "pos_receipts", "pos_orders", "pos_sync_events", "pos_sync_batches", "idempotency_keys", "devices"]) {
      await fixture.unsafe(`DELETE FROM ${table} WHERE org_id = $1::uuid`, [ORG]);
    }
    await fixture`DELETE FROM license_events WHERE org_id = ${ORG}`;
    await fixture`DELETE FROM licenses WHERE id = ${LIC}`;
    await fixture`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await fixture`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await fixture`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

  async function syncEvents(events: unknown[]): Promise<BatchResult> {
    const validated = validateSyncBatchRequest({ deviceId: DEV, licenseKey: KEY, batch: { batchId: randomUUID(), sequence: 1 }, events });
    if (!validated.ok) throw new Error(`invalid batch: ${JSON.stringify(validated)}`);
    const result = (await sync.processBatch(validated.request, AUTH)) as Partial<BatchResult>;
    return { accepted: result.accepted ?? [], duplicate: result.duplicate ?? [], failed: result.failed ?? [] };
  }

  function orderEvent(localOrderId: string, amount: number, soldAt: string) {
    return {
      eventId: randomUUID(),
      type: "order",
      payload: {
        localOrderId, status: "accepted", totalCents: amount, soldAt, currency: "EUR",
        platform: "g2_delivery", paymentStatus: "pending", lines: [],
      },
    };
  }

  function paymentEvent(p: { localOrderId: string; method: string; amount: number; paidAt: string; eventId?: string; localReceiptId?: string }) {
    return {
      eventId: p.eventId ?? randomUUID(),
      type: "payment",
      payload: {
        localPaymentId: `${p.localOrderId}-provider-payment`, localOrderId: p.localOrderId,
        ...(p.localReceiptId ? { localReceiptId: p.localReceiptId } : {}),
        method: p.method, amountCents: p.amount, currency: "EUR", paidAt: p.paidAt,
      },
    };
  }

  function correctionEvent(p: { localOrderId: string; from: string; to: string; amount: number; eventId?: string; currency?: string }) {
    return {
      eventId: p.eventId ?? randomUUID(),
      type: "payment_method_correction",
      payload: {
        localPaymentId: `${p.localOrderId}-provider-payment`, localOrderId: p.localOrderId,
        previousMethod: p.from, newMethod: p.to, amountCents: p.amount, currency: p.currency ?? "EUR",
        correctedAt: new Date().toISOString(), reasonCode: "pos_method_change",
      },
    };
  }

  /** A provider order settled on the register (order + manual payment), as the POS sends it. */
  async function settledOrder(method = "cash", amount = 1200) {
    const localOrderId = `g2-prov-${Date.now()}-${++seq}`;
    const paidAt = new Date(Date.now() - 60_000).toISOString();
    const result = await syncEvents([orderEvent(localOrderId, amount, paidAt), paymentEvent({ localOrderId, method, amount, paidAt })]);
    expect(result.failed).toEqual([]);
    return { localOrderId, paidAt, localPaymentId: `${localOrderId}-provider-payment`, amount };
  }

  async function paymentRow(localPaymentId: string) {
    const rows = await fixture<{ id: string; method: string; amount_cents: number; currency: string; paid_at: Date; local_receipt_id: string | null; local_order_id: string | null; created_at: Date }[]>`
      SELECT id, method, amount_cents, currency, paid_at, local_receipt_id, local_order_id, created_at
        FROM pos_sale_payments WHERE org_id = ${ORG}::uuid AND local_payment_id = ${localPaymentId}`;
    expect(rows.length, "exactly one payment row").toBe(1);
    return rows[0];
  }

  async function auditRows(localPaymentId: string) {
    return fixture<{ id: string; license_id: string; metadata: Record<string, unknown> }[]>`
      SELECT id, license_id, metadata FROM license_events
       WHERE org_id = ${ORG} AND type = ${AUDIT} AND metadata ->> 'localPaymentId' = ${localPaymentId}
       ORDER BY created_at, id`;
  }

  /** Runs `statement` as the role under test in a rolled-back transaction; returns the error (or null). */
  async function attempt(conn: ReturnType<typeof postgres>, statement: string, params: unknown[] = []) {
    try {
      await conn.begin(async (tx) => {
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
    appRole = role.r;
    const [state] = await fixture<{ triggers: number; disposable: boolean }[]>`
      SELECT (SELECT count(*)::int FROM pg_trigger WHERE tgname IN ('trg_pos_sale_payments_immutable', 'trg_pos_sale_payments_no_delete')) AS triggers,
             receipt_retention_disposable_db() AS disposable`;
    expect(state.triggers, "migrations 054 and 055 applied").toBe(2);
    expect(state.disposable, "isolated test database declared disposable").toBe(true);
    await cleanup();
    othersBefore = await othersFingerprint();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'G2 PMC', 'g2-pmc')`;
    await fixture`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'G2 PMC', 'g2.pmc@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await fixture`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}, ${CUST}, ${KEY}, 'pro', 4, 'active')`;
    await fixture`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'G2 K1', 'pos', 'active', ${LIC})`;
    await fixture`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'G2 PMC', 'EUR', 'DE')`;
  }, 60_000);

  afterAll(async () => {
    try {
      if (fixtureReady) {
        // Allowed only because the isolated database is declared disposable.
        await cleanup();
        expect(await othersFingerprint(), "rows of other organizations unchanged").toBe(othersBefore);
      }
    } finally {
      await app?.end({ timeout: 2 }).catch(() => undefined);
      await fixture?.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("finding: a resent payment with another method is a duplicate and changes nothing", async () => {
    const o = await settledOrder("cash");
    const replay = await syncEvents([paymentEvent({ localOrderId: o.localOrderId, method: "card", amount: o.amount, paidAt: new Date().toISOString() })]);
    expect(replay.failed).toEqual([]);
    expect((await paymentRow(o.localPaymentId)).method).toBe("cash");
  });

  it("a correction event changes only the method, atomically with one audit row", async () => {
    const o = await settledOrder("cash");
    const before = await paymentRow(o.localPaymentId);
    const correction = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount });
    const result = await syncEvents([correction]);
    expect(result).toEqual({ accepted: [correction.eventId], duplicate: [], failed: [] });

    const after = await paymentRow(o.localPaymentId);
    expect(after.method).toBe("card");
    expect({ ...after, method: before.method }).toEqual(before);

    const audit = await auditRows(o.localPaymentId);
    expect(audit).toHaveLength(1);
    expect(audit[0].license_id).toBe(LIC);
    expect(audit[0].metadata).toMatchObject({
      correctionId: correction.eventId, source: "pos_sync", paymentId: before.id,
      localOrderId: o.localOrderId, deviceId: DEV, previousMethod: "cash", previousMethodRaw: "cash",
      newMethod: "card", amountCents: o.amount, currency: "EUR", reasonCode: "pos_method_change",
      actorType: "device", actorId: DEV,
    });
    expect(new Date(String(audit[0].metadata.paidAt)).getTime()).toBe(before.paid_at.getTime());

    // Reports read the payment row: the card bucket now holds the amount.
    const [totals] = await fixture<{ cash: string; card: string }[]>`
      SELECT coalesce(sum(amount_cents) FILTER (WHERE method = 'cash'), 0)::text cash,
             coalesce(sum(amount_cents) FILTER (WHERE method = 'card'), 0)::text card
        FROM pos_sale_payments WHERE org_id = ${ORG}::uuid AND local_payment_id = ${o.localPaymentId}`;
    expect(totals).toEqual({ cash: "0", card: String(o.amount) });
  });

  it("resending a correction is a no-op; an older correction never reverts a newer one", async () => {
    const o = await settledOrder("cash");
    const first = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount });
    expect((await syncEvents([first])).accepted).toEqual([first.eventId]);

    // Same correction id again (POS retry after a lost response).
    expect(await syncEvents([first])).toEqual({ accepted: [], duplicate: [first.eventId], failed: [] });
    // Same change under another id: already in effect, nothing recorded.
    const again = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount });
    expect(await syncEvents([again])).toEqual({ accepted: [], duplicate: [again.eventId], failed: [] });
    expect(await auditRows(o.localPaymentId)).toHaveLength(1);

    // Back to cash: a second audited correction; the original method stays recoverable.
    const back = correctionEvent({ localOrderId: o.localOrderId, from: "card", to: "cash", amount: o.amount });
    expect((await syncEvents([back])).accepted).toEqual([back.eventId]);
    expect((await paymentRow(o.localPaymentId)).method).toBe("cash");

    // The first correction replayed, even bypassing the sync event record, is not applied again.
    const direct = await applyPaymentMethodCorrection({
      auth: AUTH, correctionId: first.eventId, payload: first.payload as never, currency: "EUR",
      batchId: randomUUID(), actor: { actorType: "device", deviceId: DEV },
    });
    expect(direct).toEqual({ status: "duplicate" });
    expect((await paymentRow(o.localPaymentId)).method).toBe("cash");

    const audit = await auditRows(o.localPaymentId);
    expect(audit.map((r) => [r.metadata.previousMethod, r.metadata.newMethod])).toEqual([["cash", "card"], ["card", "cash"]]);
  });

  it("a correction that arrives before its payment fails retryably and applies on retry", async () => {
    const localOrderId = `g2-late-${Date.now()}`;
    const paidAt = new Date().toISOString();
    const correction = correctionEvent({ localOrderId, from: "cash", to: "card", amount: 900 });
    const early = await syncEvents([correction]);
    expect(early.failed).toEqual([expect.objectContaining({ eventId: correction.eventId, code: "payment_not_found" })]);

    expect((await syncEvents([orderEvent(localOrderId, 900, paidAt), paymentEvent({ localOrderId, method: "cash", amount: 900, paidAt })])).failed).toEqual([]);
    expect((await syncEvents([correction])).accepted).toEqual([correction.eventId]);
    expect((await paymentRow(`${localOrderId}-provider-payment`)).method).toBe("card");
  });

  it("rejects mismatching amount / currency, conflicting methods, receipt payments and cancelled orders", async () => {
    const o = await settledOrder("cash");
    const wrongAmount = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount + 1 });
    const wrongCurrency = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount, currency: "USD" });
    const res = await syncEvents([wrongAmount, wrongCurrency]);
    expect(res.failed.map((f) => f.code)).toEqual(["correction_amount_mismatch", "currency_mismatch"]);

    const voucher = await settledOrder("voucher");
    const conflict = correctionEvent({ localOrderId: voucher.localOrderId, from: "cash", to: "card", amount: voucher.amount });
    expect((await syncEvents([conflict])).failed.map((f) => f.code)).toEqual(["correction_method_conflict"]);

    // A sale payment linked to a receipt: the Admin receipt correction is the audited path.
    const saleOrderId = `g2-sale-${Date.now()}`;
    const paidAt = new Date().toISOString();
    expect((await syncEvents([paymentEvent({ localOrderId: saleOrderId, method: "cash", amount: 500, paidAt, localReceiptId: `${saleOrderId}-r` })])).failed).toEqual([]);
    const linked = correctionEvent({ localOrderId: saleOrderId, from: "cash", to: "card", amount: 500 });
    expect((await syncEvents([linked])).failed.map((f) => f.code)).toEqual(["correction_receipt_linked"]);

    const cancelled = await settledOrder("cash");
    await fixture`UPDATE pos_orders SET status = 'cancelled' WHERE org_id = ${ORG}::uuid AND local_order_id = ${cancelled.localOrderId}`;
    const late = correctionEvent({ localOrderId: cancelled.localOrderId, from: "cash", to: "card", amount: cancelled.amount });
    expect((await syncEvents([late])).failed.map((f) => f.code)).toEqual(["correction_order_cancelled"]);

    for (const [id, method] of [[o.localPaymentId, "cash"], [voucher.localPaymentId, "voucher"], [`${saleOrderId}-provider-payment`, "cash"], [cancelled.localPaymentId, "cash"]]) {
      expect((await paymentRow(id)).method).toBe(method);
      expect(await auditRows(id)).toHaveLength(0);
    }
  });

  it("an employee attestation that does not verify is refused, never downgraded to the device", async () => {
    const o = await settledOrder("cash");
    const forged = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount });
    (forged.payload as Record<string, unknown>).correctedBy = { sessionId: randomUUID(), proof: "a".repeat(64) };
    expect((await syncEvents([forged])).failed.map((f) => f.code)).toEqual(["correction_not_authorized"]);
    expect((await paymentRow(o.localPaymentId)).method).toBe("cash");
  });

  it("database boundary for the role under test: audit rows and payment amounts cannot be rewritten", async () => {
    const o = await settledOrder("cash");
    const c = correctionEvent({ localOrderId: o.localOrderId, from: "cash", to: "card", amount: o.amount });
    expect((await syncEvents([c])).accepted).toEqual([c.eventId]);
    const [audit] = await auditRows(o.localPaymentId);
    const row = await paymentRow(o.localPaymentId);

    const amountChange = await attempt(app, "UPDATE pos_sale_payments SET amount_cents = amount_cents + 1 WHERE id = $1::uuid", [row.id]);
    const paidAtChange = await attempt(app, "UPDATE pos_sale_payments SET paid_at = paid_at - interval '1 day' WHERE id = $1::uuid", [row.id]);
    if (appRole === "caisty_app") {
      // Column grants (054) and SELECT/INSERT-only audit store (AUDIT.DBROLE.1).
      expect(amountChange).toMatchObject({ message: expect.stringMatching(/permission denied/) });
      expect(paidAtChange).toMatchObject({ message: expect.stringMatching(/permission denied/) });
      expect(await attempt(app, "UPDATE license_events SET metadata = '{}'::jsonb WHERE id = $1", [audit.id])).toMatchObject({ message: expect.stringMatching(/permission denied/) });
      expect(await attempt(app, "DELETE FROM license_events WHERE id = $1", [audit.id])).toMatchObject({ message: expect.stringMatching(/permission denied/) });
      // The correction itself stays inside the grant.
      expect(await attempt(app, "UPDATE pos_sale_payments SET method = 'cash', updated_at = now() WHERE id = $1::uuid", [row.id])).toBeNull();
    } else {
      // Privileged roles: the 054 triggers still refuse financial / identity changes.
      expect(amountChange).toMatchObject({ code: "42501", message: expect.stringMatching(/amount_cents cannot be changed/) });
      expect(paidAtChange).toMatchObject({ code: "42501", message: expect.stringMatching(/paid_at cannot be changed/) });
    }
    expect((await paymentRow(o.localPaymentId)).method).toBe("card");
    expect(await auditRows(o.localPaymentId)).toHaveLength(1);
  });
});
