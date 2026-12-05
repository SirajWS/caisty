import { createHash, randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadPosFinancialReportingForPeriod } from "../../lib/portalFinancialReportingLoad.js";
import { computeOrderCancelProof, orderCancelProofMessage } from "../orderCancelAuthorization.js";
import { PosPullService } from "../PosPullService.js";
import { PosSyncService } from "../PosSyncService.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";

/**
 * EMP.1e.FIX.2 / ORDERS.SYNC.1 — shared online orders across registers,
 * through the real sync path (validateSyncBatchRequest + processBatch) and the
 * real pull service, against live PostgreSQL in isolated organizations that
 * are removed afterwards. Host vitest skips this file unless
 * CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "e1f20001-aaaa-4aa1-8a01-0000000e1f21";
const CUST = "e1f20002-aaaa-4aa1-8a01-0000000e1f22";
const LIC = "e1f20003-aaaa-4aa1-8a01-0000000e1f23";
const K19 = "e1f20004-aaaa-4aa1-8a01-0000000e1f24";
const K20 = "e1f20005-aaaa-4aa1-8a01-0000000e1f25";
const K21 = "e1f20006-aaaa-4aa1-8a01-0000000e1f26";
const KHALIL = "e1f20007-aaaa-4aa1-8a01-0000000e1f27";
const ABIR = "e1f20008-aaaa-4aa1-8a01-0000000e1f28";
const KHALIL_K20 = "e1f20009-aaaa-4aa1-8a01-0000000e1f29";
const ABIR_K20 = "e1f2000a-aaaa-4aa1-8a01-0000000e1f2a";
const OTHER_ORG = "e1f2000b-aaaa-4aa1-8a01-0000000e1f2b";
const OTHER_CUST = "e1f2000c-aaaa-4aa1-8a01-0000000e1f2c";
const OTHER_LIC = "e1f2000d-aaaa-4aa1-8a01-0000000e1f2d";
const OTHER_DEV = "e1f2000e-aaaa-4aa1-8a01-0000000e1f2e";
const KHALIL_BEARER = "fix2-khalil-k20";
const ABIR_BEARER = "fix2-abir-k20";
const tokenHash = (bearer: string) => createHash("sha256").update(bearer, "utf8").digest("hex");

const authOf = (deviceId: string, orgId = ORG, customerId = CUST, licenseId = LIC) => ({
  orgId,
  customerId,
  deviceId,
  licenseId,
});

describe.skipIf(!LIVE)("EMP.1e.FIX.2 live cross-device order sync", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  const service = new PosSyncService();
  const pull = new PosPullService();
  const soldAt = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const eventIds = new Map<string, string>();

  async function merchantCounts() {
    const [row] = await sql<{ orders: number; events: number; syncEvents: number }[]>`
      SELECT
        (SELECT count(*)::int FROM pos_orders WHERE org_id = ${MERCHANT_ORG}::uuid) AS orders,
        (SELECT count(*)::int FROM license_events WHERE org_id = ${MERCHANT_ORG}) AS events,
        (SELECT count(*)::int FROM pos_sync_events WHERE org_id = ${MERCHANT_ORG}::uuid) AS "syncEvents"
    `;
    return row;
  }

  async function cleanupOrg(orgId: string, custId: string, licId: string, deviceIds: string[]) {
    await sql`DELETE FROM license_events WHERE org_id = ${orgId}`;
    await sql`DELETE FROM pos_sync_events WHERE org_id = ${orgId}::uuid`;
    await sql`DELETE FROM pos_sync_batches WHERE org_id = ${orgId}::uuid`;
    await sql`DELETE FROM pos_order_lines WHERE org_id = ${orgId}::uuid`;
    await sql`DELETE FROM pos_orders WHERE org_id = ${orgId}::uuid`;
    await sql`DELETE FROM employee_sessions WHERE org_id = ${orgId}::uuid`;
    await sql`DELETE FROM employees WHERE org_id = ${orgId}::uuid`;
    for (const id of deviceIds) await sql`DELETE FROM devices WHERE id = ${id}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${licId}`;
    await sql`DELETE FROM business_profiles WHERE org_id = ${orgId}::uuid`;
    await sql`DELETE FROM customers WHERE id = ${custId}::uuid`;
    await sql`DELETE FROM orgs WHERE id = ${orgId}::uuid`;
  }

  const cleanupAll = async () => {
    await cleanupOrg(ORG, CUST, LIC, [K19, K20, K21]);
    await cleanupOrg(OTHER_ORG, OTHER_CUST, OTHER_LIC, [OTHER_DEV]);
  };

  /** The POS derives one event id per online order; every register sends it. */
  function eventIdFor(localOrderId: string) {
    if (!eventIds.has(localOrderId)) eventIds.set(localOrderId, randomUUID());
    return eventIds.get(localOrderId)!;
  }

  function cancellation(localOrderId: string, sessionId: string, bearer: string) {
    const cancelledAt = new Date(Date.now() - 60 * 1000).toISOString();
    return {
      sessionId,
      cancelledAt,
      proof: computeOrderCancelProof(
        tokenHash(bearer),
        orderCancelProofMessage({ sessionId, localOrderId, cancelledAt }),
      ),
    };
  }

  function orderEvent(localOrderId: string, extra: Record<string, unknown> = {}) {
    return {
      eventId: eventIdFor(localOrderId),
      type: "order",
      payload: {
        localOrderId,
        platform: "thunder",
        status: "new",
        paymentStatus: "pending",
        totalCents: 6000,
        currency: "TND",
        soldAt,
        ...extra,
      },
    };
  }

  const withCustomer = {
    customerName: "Test Customer",
    customerPhone: "+216 20 000 000",
    deliveryAddress: "1 Test Street",
    customerNote: "Ring twice",
  };

  async function syncFrom(auth: ReturnType<typeof authOf>, ...events: Record<string, unknown>[]) {
    const parsed = validateSyncBatchRequest({
      deviceId: auth.deviceId,
      licenseKey: "CSTY-E1F2",
      batch: { batchId: randomUUID(), sentAt: new Date().toISOString() },
      events,
    });
    if (!parsed.ok) throw new Error(`invalid batch: ${parsed.error.message}`);
    return service.processBatch(parsed.request, auth);
  }

  const outcome = (res: Awaited<ReturnType<typeof syncFrom>>) =>
    res.counts.accepted ? "accepted" : res.counts.duplicate ? "duplicate" : `failed:${res.failed[0]?.code}`;

  async function rows(localOrderId: string, orgId = ORG) {
    return sql<{ device_id: string; status: string; payment_status: string | null; customer_name: string | null; customer_phone: string | null; delivery_address: string | null; customer_note: string | null }[]>`
      SELECT device_id, status, payment_status, customer_name, customer_phone, delivery_address, customer_note
      FROM pos_orders WHERE org_id = ${orgId}::uuid AND local_order_id = ${localOrderId}
    `;
  }

  async function audit(localOrderId: string) {
    return sql<{ actor_id: string; session_id: string; device_id: string; order_device_id: string }[]>`
      SELECT metadata->>'actorId' AS actor_id, metadata->>'sessionId' AS session_id,
             metadata->>'deviceId' AS device_id, metadata->>'orderDeviceId' AS order_device_id
      FROM license_events
      WHERE type = 'order_cancelled' AND metadata->>'localOrderId' = ${localOrderId}
        AND org_id IN (${ORG}, ${OTHER_ORG})
    `;
  }

  const khalilCancel = (id: string, extra: Record<string, unknown> = {}) =>
    orderEvent(id, { status: "cancelled", cancellation: cancellation(id, KHALIL_K20, KHALIL_BEARER), ...extra });

  let merchantBefore: Awaited<ReturnType<typeof merchantCounts>>;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    if (databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1")) {
      throw new Error("Live PostgreSQL verification must use Docker-internal DATABASE_URL");
    }
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    await cleanupAll();
    merchantBefore = await merchantCounts();
    for (const [orgId, custId, licId, slug] of [
      [ORG, CUST, LIC, "emp1e-fix2-iso"],
      [OTHER_ORG, OTHER_CUST, OTHER_LIC, "emp1e-fix2-other"],
    ]) {
      await sql`INSERT INTO orgs (id, name, slug) VALUES (${orgId}::uuid, ${slug}, ${slug})`;
      await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
        VALUES (${custId}::uuid, ${orgId}::uuid, ${slug}, ${`${slug}@caisty.local`}, 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
      await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
        VALUES (${licId}, ${orgId}::uuid, ${custId}::uuid, ${`CSTY-${slug}`}, 'pro', 4, 'active')`;
      await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
        VALUES (${orgId}::uuid, ${slug}, 'TND', 'TN')`;
    }
    for (const [id, name] of [[K19, "K19"], [K20, "K20"], [K21, "K21"]]) {
      await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
        VALUES (${id}::uuid, ${ORG}::uuid, ${CUST}::uuid, ${name}, 'pos', 'active', ${LIC})`;
    }
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${OTHER_DEV}::uuid, ${OTHER_ORG}::uuid, ${OTHER_CUST}::uuid, 'Other', 'pos', 'active', ${OTHER_LIC})`;
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${KHALIL}::uuid, ${ORG}::uuid, 'Khalil (fix2)', 'MANAGER', 'active'),
             (${ABIR}::uuid, ${ORG}::uuid, 'Abir (fix2)', 'CASHIER', 'active')`;
    await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
      VALUES (${KHALIL_K20}::uuid, ${ORG}::uuid, ${KHALIL}::uuid, ${K20}::uuid,
              NOW() - interval '1 hour', NOW() + interval '8 hours', ${tokenHash(KHALIL_BEARER)}),
             (${ABIR_K20}::uuid, ${ORG}::uuid, ${ABIR}::uuid, ${K20}::uuid,
              NOW() - interval '1 hour', NOW() + interval '8 hours', ${tokenHash(ABIR_BEARER)})`;
  });

  afterAll(async () => {
    try {
      if (sql) {
        await cleanupAll();
        expect(await merchantCounts()).toEqual(merchantBefore);
      }
    } finally {
      await sql?.end({ timeout: 4 });
    }
  });

  it("lets K20 move an order created on K19 forward without creating a second row", async () => {
    expect(outcome(await syncFrom(authOf(K19), orderEvent("x-1", withCustomer)))).toBe("accepted");
    // K20 pulled the order without customer fields; its update must not erase them.
    expect(outcome(await syncFrom(authOf(K20), orderEvent("x-1", { status: "accepted" })))).toBe("accepted");
    const [row, ...more] = await rows("x-1");
    expect(more).toHaveLength(0);
    expect(row).toMatchObject({
      device_id: K19,
      status: "accepted",
      customer_name: "Test Customer",
      customer_phone: "+216 20 000 000",
      delivery_address: "1 Test Street",
      customer_note: "Ring twice",
    });
  });

  it("rejects Abir (CASHIER) and an unattested cancellation from K20", async () => {
    const abir = orderEvent("x-1", { status: "cancelled", cancellation: cancellation("x-1", ABIR_K20, ABIR_BEARER) });
    expect(outcome(await syncFrom(authOf(K20), abir))).toBe("failed:CANCEL_NOT_AUTHORIZED");
    expect(outcome(await syncFrom(authOf(K20), orderEvent("x-1", { status: "cancelled" })))).toBe(
      "failed:CANCEL_AUTHORIZATION_REQUIRED",
    );
    expect((await rows("x-1"))[0].status).toBe("accepted");
    expect(await audit("x-1")).toHaveLength(0);
  });

  it("accepts Khalil (MANAGER) on K20 for the K19 order and audits both devices", async () => {
    expect(outcome(await syncFrom(authOf(K20), khalilCancel("x-1")))).toBe("accepted");
    const all = await rows("x-1");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ device_id: K19, status: "cancelled" });
    expect(await audit("x-1")).toEqual([
      { actor_id: KHALIL, session_id: KHALIL_K20, device_id: K20, order_device_id: K19 },
    ]);
  });

  it("keeps repeated and stale updates idempotent from either register", async () => {
    expect(outcome(await syncFrom(authOf(K20), khalilCancel("x-1")))).toBe("duplicate");
    expect(outcome(await syncFrom(authOf(K19), orderEvent("x-1", { status: "accepted" })))).toBe("duplicate");
    expect((await rows("x-1"))[0].status).toBe("cancelled");
    expect(await audit("x-1")).toHaveLength(1);
  });

  it("propagates the cancellation to K19 through the pull with the owner device", async () => {
    const res = await pull.pullChanges(
      {
        schemaVersion: 1,
        deviceId: K19,
        licenseKey: "CSTY-E1F2",
        cursors: { orders: null, receipts: null, payments: null, receiptEvents: null, shifts: null, channels: null },
        limit: 200,
      },
      authOf(K19),
    );
    const snap = res.changes.orders.find((o) => o.localOrderId === "x-1");
    expect(snap).toMatchObject({ status: "cancelled", sourceDeviceId: K19 });
    // ORDERS.SYNC.1 — fulfillment details reach the other register (no email).
    const k20View = await pull.pullChanges(
      {
        schemaVersion: 1,
        deviceId: K20,
        licenseKey: "CSTY-E1F2",
        cursors: { orders: null, receipts: null, payments: null, receiptEvents: null, shifts: null, channels: null },
        limit: 200,
      },
      authOf(K20),
    );
    const forK20 = k20View.changes.orders.find((o) => o.localOrderId === "x-1");
    expect(forK20).toMatchObject({
      customerName: "Test Customer",
      customerPhone: "+216 20 000 000",
      deliveryAddress: "1 Test Street",
      customerNote: "Ring twice",
    });
    expect(forK20).not.toHaveProperty("customerEmail");
    // Organization isolation: another organization's pull never sees it.
    const foreign = await pull.pullChanges(
      {
        schemaVersion: 1,
        deviceId: OTHER_DEV,
        licenseKey: "CSTY-E1F2",
        cursors: { orders: null, receipts: null, payments: null, receiptEvents: null, shifts: null, channels: null },
        limit: 200,
      },
      authOf(OTHER_DEV, OTHER_ORG, OTHER_CUST, OTHER_LIC),
    );
    expect(foreign.changes.orders.some((o) => o.localOrderId === "x-1")).toBe(false);
  });

  it("protects paid and completed orders from K20 cancellation", async () => {
    expect(outcome(await syncFrom(authOf(K19), orderEvent("x-paid")))).toBe("accepted");
    // Online payments are confirmed by the separate payment event; set its result.
    await sql`UPDATE pos_orders SET payment_status = 'paid' WHERE org_id = ${ORG}::uuid AND local_order_id = 'x-paid'`;
    expect(outcome(await syncFrom(authOf(K20), khalilCancel("x-paid", { paymentStatus: "paid" })))).toBe(
      "failed:CANCEL_PAID_ORDER",
    );
    expect(outcome(await syncFrom(authOf(K19), orderEvent("x-done", { status: "delivered" })))).toBe("accepted");
    expect(outcome(await syncFrom(authOf(K20), khalilCancel("x-done")))).toBe("failed:CANCEL_COMPLETED_ORDER");
    expect((await rows("x-paid"))[0]).toMatchObject({ status: "new", payment_status: "paid" });
    expect((await rows("x-done"))[0].status).toBe("delivered");
    expect(await audit("x-paid")).toHaveLength(0);
    expect(await audit("x-done")).toHaveLength(0);
  });

  it("records exactly one audit event for concurrent K20 cancellations of a K19 order", async () => {
    expect(outcome(await syncFrom(authOf(K19), orderEvent("x-race")))).toBe("accepted");
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const locker = sql.begin(async (tx) => {
      await tx`SELECT id FROM pos_orders WHERE org_id = ${ORG}::uuid AND local_order_id = 'x-race' FOR UPDATE`;
      locked();
      await released;
    });
    await lockHeld;
    const pending = Promise.all([1, 2, 3, 4].map(() => syncFrom(authOf(K20), khalilCancel("x-race"))));
    for (let i = 0; i < 100; i += 1) {
      const [{ waiting }] = await sql<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
      `;
      if (waiting >= 4) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    release();
    await locker;
    const results = (await pending).map(outcome);
    expect(results.filter((r) => r === "accepted")).toHaveLength(1);
    expect(results.filter((r) => r === "duplicate")).toHaveLength(3);
    expect(await rows("x-race")).toHaveLength(1);
    expect(await audit("x-race")).toHaveLength(1);
  });

  it("denies cross-organization cancellation and leaves the other organization untouched", async () => {
    const foreign = await syncFrom(
      authOf(OTHER_DEV, OTHER_ORG, OTHER_CUST, OTHER_LIC),
      orderEvent("x-1", { status: "cancelled", cancellation: cancellation("x-1", KHALIL_K20, KHALIL_BEARER) }),
    );
    expect(outcome(foreign)).toBe("failed:CANCEL_NOT_AUTHORIZED");
    expect(await rows("x-1", OTHER_ORG)).toHaveLength(0);
    expect(await rows("x-1")).toHaveLength(1);
    expect(await audit("x-1")).toHaveLength(1);
  });

  it("rejects an ambiguous historical duplicate explicitly", async () => {
    for (const device of [K19, K20]) {
      await sql`INSERT INTO pos_orders (org_id, customer_id, device_id, local_order_id, status, total_cents, currency, sold_at, platform, payment_status)
        VALUES (${ORG}::uuid, ${CUST}::uuid, ${device}::uuid, 'x-dup', 'new', 6000, 'TND', ${soldAt}, 'thunder', 'pending')`;
    }
    const res = await syncFrom(authOf(K21), orderEvent("x-dup", { status: "accepted" }));
    expect(outcome(res)).toBe("failed:ORDER_AMBIGUOUS");
    const all = await rows("x-dup");
    expect(all).toHaveLength(2);
    expect(all.every((r) => r.status === "new")).toBe(true);
  });

  it("counts the confirmed cross-device cancellations in reporting", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(soldAt));
    const finance = await loadPosFinancialReportingForPeriod({
      orgId: ORG,
      customerId: CUST,
      period: { kind: "custom", period: "custom", from: today, to: today },
    });
    expect(finance.counts.unpaidCancellationCount).toBe(2);
  });
});
