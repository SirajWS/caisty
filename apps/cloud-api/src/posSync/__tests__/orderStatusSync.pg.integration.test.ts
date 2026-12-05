import { createHash, randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadPosFinancialReportingForPeriod } from "../../lib/portalFinancialReportingLoad.js";
import { computeOrderCancelProof, orderCancelProofMessage } from "../orderCancelAuthorization.js";
import { PosSyncService } from "../PosSyncService.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";

/**
 * EMP.1e.FIX.1 — order status sync and atomic cancellation through the real
 * sync path (validateSyncBatchRequest + PosSyncService.processBatch) against
 * live PostgreSQL, in an isolated organization that is removed afterwards.
 * Host vitest skips this file unless CAISTY_PG_INTEGRATION=1.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const MERCHANT_ORG = "274feef2-3691-4228-91e4-c0d455f8062b";

const ORG = "e1f10001-aaaa-4aa1-8a01-0000000e1f01";
const CUST = "e1f10002-aaaa-4aa1-8a01-0000000e1f02";
const LIC = "e1f10003-aaaa-4aa1-8a01-0000000e1f03";
const DEV = "e1f10004-aaaa-4aa1-8a01-0000000e1f04";
const KHALIL = "e1f10005-aaaa-4aa1-8a01-0000000e1f05";
const ABIR = "e1f10006-aaaa-4aa1-8a01-0000000e1f06";
const KHALIL_SESSION = "e1f10007-aaaa-4aa1-8a01-0000000e1f07";
const ABIR_SESSION = "e1f10008-aaaa-4aa1-8a01-0000000e1f08";
const LICENSE_KEY = "CSTY-E1F-FIX1";
const KHALIL_BEARER = "emp1e-fix1-khalil-bearer";
const ABIR_BEARER = "emp1e-fix1-abir-bearer";
const tokenHash = (bearer: string) => createHash("sha256").update(bearer, "utf8").digest("hex");

const auth = { orgId: ORG, customerId: CUST, deviceId: DEV, licenseId: LIC };

describe.skipIf(!LIVE)("EMP.1e.FIX.1 live order status sync and atomic cancellation", () => {
  const databaseUrl = process.env.DATABASE_URL || "";
  let sql: ReturnType<typeof postgres>;
  const service = new PosSyncService();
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

  async function cleanupIsolated() {
    await sql`DELETE FROM license_events WHERE org_id = ${ORG}`;
    await sql`DELETE FROM pos_sync_events WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_sync_batches WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_order_lines WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM pos_orders WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM employee_sessions WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM employee_permission_overrides WHERE employee_id IN (${KHALIL}::uuid, ${ABIR}::uuid)`;
    await sql`DELETE FROM employees WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM devices WHERE id = ${DEV}::uuid`;
    await sql`DELETE FROM licenses WHERE id = ${LIC}`;
    await sql`DELETE FROM business_profiles WHERE org_id = ${ORG}::uuid`;
    await sql`DELETE FROM customers WHERE id = ${CUST}::uuid`;
    await sql`DELETE FROM orgs WHERE id = ${ORG}::uuid`;
  }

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

  /** One order event, always with the order's deterministic event id (as the POS sends it). */
  function orderEvent(localOrderId: string, extra: Record<string, unknown> = {}) {
    return {
      eventId: eventIdFor(localOrderId),
      type: "order",
      payload: {
        localOrderId,
        status: "new",
        paymentStatus: "pending",
        totalCents: 9000,
        currency: "TND",
        soldAt,
        ...extra,
      },
    };
  }

  async function sync(...events: Record<string, unknown>[]) {
    const parsed = validateSyncBatchRequest({
      deviceId: DEV,
      licenseKey: LICENSE_KEY,
      batch: { batchId: randomUUID(), sentAt: new Date().toISOString() },
      events,
    });
    if (!parsed.ok) throw new Error(`invalid batch: ${parsed.error.message}`);
    return service.processBatch(parsed.request, auth);
  }

  const outcome = (res: Awaited<ReturnType<typeof sync>>) =>
    res.counts.accepted ? "accepted" : res.counts.duplicate ? "duplicate" : `failed:${res.failed[0]?.code}`;

  async function order(localOrderId: string) {
    const [row] = await sql<{ status: string; payment_status: string | null; total_cents: number }[]>`
      SELECT status, payment_status, total_cents FROM pos_orders
      WHERE org_id = ${ORG}::uuid AND local_order_id = ${localOrderId}
    `;
    return row;
  }

  async function auditEvents(localOrderId: string) {
    return sql<{ actor_id: string; session_id: string }[]>`
      SELECT metadata->>'actorId' AS actor_id, metadata->>'sessionId' AS session_id
      FROM license_events
      WHERE org_id = ${ORG} AND type = 'order_cancelled' AND metadata->>'localOrderId' = ${localOrderId}
    `;
  }

  let merchantBefore: Awaited<ReturnType<typeof merchantCounts>>;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("CAISTY_PG_INTEGRATION=1 requires DATABASE_URL");
    if (databaseUrl.includes("localhost") || databaseUrl.includes("127.0.0.1")) {
      throw new Error("Live PostgreSQL verification must use Docker-internal DATABASE_URL");
    }
    sql = postgres(databaseUrl, { max: 4, connect_timeout: 8, onnotice: () => {} });
    if (ORG === MERCHANT_ORG) throw new Error("Refusing merchant org");
    await cleanupIsolated();
    merchantBefore = await merchantCounts();
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG}::uuid, 'EMP.1e.FIX.1 Isolated', 'emp1e-fix1-iso')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST}::uuid, ${ORG}::uuid, 'E1F', 'e1f-fix1@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC}, ${ORG}::uuid, ${CUST}::uuid, ${LICENSE_KEY}, 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV}::uuid, ${ORG}::uuid, ${CUST}::uuid, 'E1F POS', 'pos', 'active', ${LIC})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG}::uuid, 'E1F Isolated', 'TND', 'TN')`;
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${KHALIL}::uuid, ${ORG}::uuid, 'Khalil (test)', 'MANAGER', 'active'),
             (${ABIR}::uuid, ${ORG}::uuid, 'Abir (test)', 'CASHIER', 'active')`;
    await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
      VALUES (${KHALIL_SESSION}::uuid, ${ORG}::uuid, ${KHALIL}::uuid, ${DEV}::uuid,
              NOW() - interval '1 hour', NOW() + interval '8 hours', ${tokenHash(KHALIL_BEARER)}),
             (${ABIR_SESSION}::uuid, ${ORG}::uuid, ${ABIR}::uuid, ${DEV}::uuid,
              NOW() - interval '1 hour', NOW() + interval '8 hours', ${tokenHash(ABIR_BEARER)})`;
  });

  afterAll(async () => {
    try {
      if (sql) {
        await cleanupIsolated();
        expect(await merchantCounts()).toEqual(merchantBefore);
      }
    } finally {
      await sql?.end({ timeout: 4 });
    }
  });

  it("creates an order and applies a later status sent with the same event id", async () => {
    expect(outcome(await sync(orderEvent("fix1-a")))).toBe("accepted");
    expect((await order("fix1-a")).status).toBe("new");
    expect(outcome(await sync(orderEvent("fix1-a", { status: "accepted" })))).toBe("accepted");
    expect((await order("fix1-a")).status).toBe("accepted");
  });

  it("follows the lifecycle and ignores stale statuses (reported as duplicate)", async () => {
    expect(outcome(await sync(orderEvent("fix1-a", { status: "ready" })))).toBe("accepted");
    expect(outcome(await sync(orderEvent("fix1-a", { status: "accepted" })))).toBe("duplicate");
    expect((await order("fix1-a")).status).toBe("ready");
    expect(outcome(await sync(orderEvent("fix1-a", { status: "delivered" })))).toBe("accepted");
    expect(outcome(await sync(orderEvent("fix1-a", { status: "ready" })))).toBe("duplicate");
    expect((await order("fix1-a")).status).toBe("delivered");
  });

  it("refuses to cancel a delivered order", async () => {
    const res = await sync(
      orderEvent("fix1-a", { status: "cancelled", cancellation: cancellation("fix1-a", KHALIL_SESSION, KHALIL_BEARER) }),
    );
    expect(outcome(res)).toBe("failed:CANCEL_COMPLETED_ORDER");
    expect((await order("fix1-a")).status).toBe("delivered");
    expect(await auditEvents("fix1-a")).toHaveLength(0);
  });

  it("rejects Abir (CASHIER) and an unattested cancellation; the order stays open", async () => {
    expect(outcome(await sync(orderEvent("fix1-b")))).toBe("accepted");
    const abir = await sync(
      orderEvent("fix1-b", { status: "cancelled", cancellation: cancellation("fix1-b", ABIR_SESSION, ABIR_BEARER) }),
    );
    expect(outcome(abir)).toBe("failed:CANCEL_NOT_AUTHORIZED");
    expect(outcome(await sync(orderEvent("fix1-b", { status: "cancelled" })))).toBe(
      "failed:CANCEL_AUTHORIZATION_REQUIRED",
    );
    expect((await order("fix1-b")).status).toBe("new");
    expect(await auditEvents("fix1-b")).toHaveLength(0);
  });

  it("accepts Khalil (MANAGER) and records exactly one audit event with his Cloud identity", async () => {
    const res = await sync(
      orderEvent("fix1-b", { status: "cancelled", cancellation: cancellation("fix1-b", KHALIL_SESSION, KHALIL_BEARER) }),
    );
    expect(outcome(res)).toBe("accepted");
    expect((await order("fix1-b")).status).toBe("cancelled");
    expect(await auditEvents("fix1-b")).toEqual([{ actor_id: KHALIL, session_id: KHALIL_SESSION }]);
  });

  it("keeps a repeated cancellation idempotent and never reopens the cancelled order", async () => {
    const again = await sync(
      orderEvent("fix1-b", { status: "cancelled", cancellation: cancellation("fix1-b", KHALIL_SESSION, KHALIL_BEARER) }),
    );
    expect(outcome(again)).toBe("duplicate");
    expect(outcome(await sync(orderEvent("fix1-b", { status: "new" })))).toBe("duplicate");
    expect(outcome(await sync(orderEvent("fix1-b", { status: "ready" })))).toBe("duplicate");
    expect((await order("fix1-b")).status).toBe("cancelled");
    expect(await auditEvents("fix1-b")).toHaveLength(1);
  });

  it("refuses to cancel a paid order", async () => {
    expect(outcome(await sync(orderEvent("fix1-c", { paymentStatus: "paid", totalCents: 6000 })))).toBe("accepted");
    const res = await sync(
      orderEvent("fix1-c", {
        status: "cancelled",
        paymentStatus: "paid",
        totalCents: 6000,
        cancellation: cancellation("fix1-c", KHALIL_SESSION, KHALIL_BEARER),
      }),
    );
    expect(outcome(res)).toBe("failed:CANCEL_PAID_ORDER");
    expect(await order("fix1-c")).toMatchObject({ status: "new", payment_status: "paid" });
    expect(await auditEvents("fix1-c")).toHaveLength(0);
  });

  it("records exactly one audit event for concurrent cancellations", async () => {
    expect(outcome(await sync(orderEvent("fix1-d")))).toBe("accepted");
    const cancel = () =>
      sync(
        orderEvent("fix1-d", { status: "cancelled", cancellation: cancellation("fix1-d", KHALIL_SESSION, KHALIL_BEARER) }),
      );
    // Hold the order row lock so all four requests pass the snapshot read and
    // authorization and then queue on the conditional UPDATE at the same time.
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const locker = sql.begin(async (tx) => {
      await tx`SELECT id FROM pos_orders WHERE org_id = ${ORG}::uuid AND local_order_id = 'fix1-d' FOR UPDATE`;
      locked();
      await released;
    });
    await lockHeld;
    const pending = Promise.all([cancel(), cancel(), cancel(), cancel()]);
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
    expect((await order("fix1-d")).status).toBe("cancelled");
    expect(await auditEvents("fix1-d")).toEqual([{ actor_id: KHALIL, session_id: KHALIL_SESSION }]);
  });

  it("keeps amount and currency conflicts rejected on a known order event", async () => {
    const amount = await sync(orderEvent("fix1-b", { status: "cancelled", totalCents: 9100 }));
    expect(amount.counts.failed).toBe(1);
    const currency = await sync(orderEvent("fix1-b", { status: "cancelled", currency: "EUR" }));
    expect(currency.counts.failed).toBe(1);
    expect(await order("fix1-b")).toMatchObject({ status: "cancelled", total_cents: 9000 });
  });

  it("counts confirmed Cloud cancellations of unpaid orders in reporting", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(soldAt));
    const finance = await loadPosFinancialReportingForPeriod({
      orgId: ORG,
      customerId: CUST,
      period: { kind: "custom", period: "custom", from: today, to: today },
    });
    expect(finance.counts.unpaidCancellationAvailable).toBe(true);
    expect(finance.counts.unpaidCancellationCount).toBe(2);
  });
});
