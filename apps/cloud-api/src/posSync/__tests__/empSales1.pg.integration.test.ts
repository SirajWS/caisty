import { createHash, randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { executePosLineRefund } from "../../lib/posRefundService.js";
import { fetchPosReceiptHistoryPage } from "../../lib/posReceiptHistory.js";
import { fetchPortalReceiptDetail, fetchPortalReceiptsPage } from "../../lib/portalReceiptsPage.js";
import { loadReceiptSnapshotByIdentity } from "../../lib/receiptSnapshot.js";
import { createSessionNameProof } from "../../lib/employees/employeeSessionNameProof.js";
import { PosSyncService } from "../PosSyncService.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";
import { existsSync, readFileSync } from "node:fs";
import {
  computeSaleAttributionProof,
  saleAttributionProofMessage,
  saleCreatedEventId,
} from "../saleAttribution.js";

/**
 * EMP.SALES.1 — employee attribution of synced sales against live PostgreSQL
 * (application client as the API uses it; fixtures through a privileged
 * connection). Isolated synthetic organizations only, removed afterwards;
 * every merchant row is fingerprinted before and after and must be identical.
 *
 * Skipped unless CAISTY_PG_INTEGRATION=1 (run inside the Cloud API container).
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG_E = "0e5a1001-eeee-4ee1-8e01-00000e5a1e01";
const ORG_F = "0e5a1002-ffff-4ff1-8f01-00000e5a1f01";
const CUST_E = "0e5a1003-eeee-4ee1-8e01-00000e5a1e01";
const CUST_F = "0e5a1004-ffff-4ff1-8f01-00000e5a1f01";
const LIC_E = "0e5a1005-eeee-4ee1-8e01-00000e5a1e01";
const LIC_F = "0e5a1006-ffff-4ff1-8f01-00000e5a1f01";
const DEV_E1 = "0e5a1007-eeee-4ee1-8e01-00000e5a1e01";
const DEV_E2 = "0e5a1008-eeee-4ee1-8e01-00000e5a1e01";
const DEV_F1 = "0e5a1009-ffff-4ff1-8f01-00000e5a1f01";
const EMP_A = "0e5a100a-eeee-4ee1-8e01-00000e5a1e01";
const EMP_B = "0e5a100b-eeee-4ee1-8e01-00000e5a1e01";
const EMP_X = "0e5a100c-ffff-4ff1-8f01-00000e5a1f01";
const SES_A_E1 = "0e5a100d-eeee-4ee1-8e01-00000e5a1e01";
const SES_B_E1 = "0e5a100e-eeee-4ee1-8e01-00000e5a1e01";
const SES_A_E2 = "0e5a100f-eeee-4ee1-8e01-00000e5a1e01";
const SES_X_F1 = "0e5a1010-ffff-4ff1-8f01-00000e5a1f01";
const ISOLATED = [ORG_E, ORG_F];

/** Synthetic bearer values of the isolated sessions (never real credentials). */
const TOKENS: Record<string, string> = {
  [SES_A_E1]: "es1-synthetic-a-e1",
  [SES_B_E1]: "es1-synthetic-b-e1",
  [SES_A_E2]: "es1-synthetic-a-e2",
  [SES_X_F1]: "es1-synthetic-x-f1",
};
const tokenHash = (sessionId: string) => createHash("sha256").update(TOKENS[sessionId]).digest("hex");

type Org = { orgId: string; customerId: string; licenseId: string; currency: string };
const E: Org = { orgId: ORG_E, customerId: CUST_E, licenseId: LIC_E, currency: "EUR" };
const F: Org = { orgId: ORG_F, customerId: CUST_F, licenseId: LIC_F, currency: "EUR" };

type Attestation = { sessionId: string; displayName: string; proof: string; nameProof?: string };

/** Employee of each synthetic session (for the Cloud-issued name proof). */
const SESSION_EMPLOYEE: Record<string, string> = {
  [SES_A_E1]: EMP_A,
  [SES_B_E1]: EMP_B,
  [SES_A_E2]: EMP_A,
  [SES_X_F1]: EMP_X,
};

describe.skipIf(!LIVE)("EMP.SALES.1 live PostgreSQL", () => {
  let sql: ReturnType<typeof postgres>;
  let merchantBefore = "";
  const sync = new PosSyncService();
  let seq = 0;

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
      UNION ALL SELECT 'employees', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM employees x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'sessions', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM employee_sessions x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
    `;
    return rows.map((r) => `${r.t}:${r.n}:${r.h}`).join("|");
  }

  async function cleanupIsolated() {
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
      await sql`DELETE FROM employee_sessions WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM employees WHERE org_id = ${orgId}::uuid`;
      await sql`DELETE FROM devices WHERE org_id = ${orgId}::uuid`;
    }
    await sql`DELETE FROM licenses WHERE id IN (${LIC_E}, ${LIC_F})`;
    await sql`DELETE FROM business_profiles WHERE org_id IN (${ORG_E}::uuid, ${ORG_F}::uuid)`;
    await sql`DELETE FROM customers WHERE id IN (${CUST_E}::uuid, ${CUST_F}::uuid)`;
    await sql`DELETE FROM orgs WHERE id IN (${ORG_E}::uuid, ${ORG_F}::uuid)`;
  }

  /**
   * What the POS computes at checkout (verified byte-for-byte against the POS in
   * saleAttribution.test.ts) plus the name proof Cloud returned at login for the
   * session's name (`issuedName`; null = the POS has none).
   */
  function attest(
    sessionId: string,
    displayName: string,
    localReceiptId: string,
    soldAt: string,
    signWith = sessionId,
    issuedName: string | null = displayName,
  ): Attestation {
    return {
      sessionId,
      displayName,
      ...(issuedName
        ? { nameProof: createSessionNameProof({ sessionId, employeeId: SESSION_EMPLOYEE[sessionId], displayName: issuedName }) }
        : {}),
      proof: computeSaleAttributionProof(
        tokenHash(signWith),
        saleAttributionProofMessage({ sessionId, localReceiptId, soldAt, displayName }),
      ),
    };
  }

  function saleIds() {
    const stamp = `${Date.now()}-${++seq}`;
    return { localReceiptId: `es1-rcpt-${stamp}`, localOrderId: `es1-order-${stamp}`, stamp };
  }

  /** One version-2 sale (19 % VAT included). Returns the Cloud receipt id. */
  async function ingest(
    org: Org,
    deviceId: string,
    opts: {
      soldBy?: Attestation | Record<string, unknown>;
      ids?: ReturnType<typeof saleIds>;
      soldAt?: string;
      qty?: number;
      unit?: number;
    } = {},
  ): Promise<string> {
    const ids = opts.ids ?? saleIds();
    const qty = opts.qty ?? 2;
    const unit = opts.unit ?? 7000;
    const gross = qty * unit;
    const net = Math.round(gross / 1.19);
    const tax = gross - net;
    const soldAt = opts.soldAt ?? new Date().toISOString();
    const line = {
      lineIndex: 0, originalLineId: `es1-line-${ids.stamp}`, productName: "ES1 Item", sku: "ES1",
      quantity: qty, unitPriceCents: unit, preDiscountGrossCents: gross, itemDiscountCents: 0,
      cartDiscountCents: 0, finalGrossCents: gross, taxCents: tax, netCents: net, taxRateBps: 1900,
    };
    await sync.processBatch(
      {
        deviceId,
        licenseKey: org === E ? "SYNT-ES1-E" : "SYNT-ES1-F",
        batch: { batchId: randomUUID() },
        events: [
          {
            eventId: randomUUID(),
            type: "order",
            payload: {
              localOrderId: ids.localOrderId, status: "closed", totalCents: gross, currency: org.currency, soldAt,
              lines: [{ lineIndex: 0, productName: "ES1 Item", sku: "ES1", quantity: qty, unitPriceCents: unit, lineTotalCents: gross, taxRateBps: 1900 }],
            },
          },
          {
            eventId: randomUUID(),
            type: "receipt",
            payload: {
              localReceiptId: ids.localReceiptId, localOrderId: ids.localOrderId, netCents: net, taxCents: tax,
              grossCents: gross, currency: org.currency, soldAt, fiscalStatus: "pending",
              financialCalculationVersion: 2, originalLines: [line],
              ...(opts.soldBy ? { soldBy: opts.soldBy } : {}),
            } as never,
          },
          {
            eventId: randomUUID(),
            type: "payment",
            payload: {
              localPaymentId: `es1-pay-${ids.stamp}`, localOrderId: ids.localOrderId, localReceiptId: ids.localReceiptId,
              method: "card", amountCents: gross, currency: org.currency, paidAt: soldAt,
            },
          },
        ],
      },
      { orgId: org.orgId, customerId: org.customerId, deviceId, licenseId: org.licenseId },
    );
    const [row] = await sql<{ id: string }[]>`
      SELECT id FROM pos_receipts WHERE org_id = ${org.orgId}::uuid AND device_id = ${deviceId}::uuid AND local_receipt_id = ${ids.localReceiptId}
    `;
    expect(row, "ingested receipt").toBeTruthy();
    return row.id;
  }

  /** Sale signed at checkout by the session's employee, then synced. */
  async function sell(sessionId: string, name: string, deviceId = DEV_E1, extra: { soldAt?: string; org?: Org } = {}) {
    const ids = saleIds();
    const soldAt = extra.soldAt ?? new Date().toISOString();
    const receiptId = await ingest(extra.org ?? E, deviceId, { ids, soldAt, soldBy: attest(sessionId, name, ids.localReceiptId, soldAt) });
    return { receiptId, ids, soldAt };
  }

  async function createdEvents(receiptId: string) {
    return sql<{ event_id: string; actor: string | null; payload: Record<string, unknown>; occurred_at: Date; device_id: string }[]>`
      SELECT event_id, actor, payload, occurred_at, device_id FROM pos_receipt_events
      WHERE receipt_id = ${receiptId}::uuid AND event_type = 'created'
    `;
  }

  async function seller(receiptId: string) {
    const events = await createdEvents(receiptId);
    expect(events.length, "at most one created event").toBeLessThanOrEqual(1);
    const e = events[0];
    const attribution = (e?.payload as { attribution?: Record<string, unknown> } | undefined)?.attribution;
    return { name: e?.actor ?? null, employeeId: (attribution?.employeeId as string | undefined) ?? null, event: e };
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
    await sql`INSERT INTO orgs (id, name, slug) VALUES (${ORG_E}::uuid, 'ES1 Isolated E', 'es1-e'), (${ORG_F}::uuid, 'ES1 Isolated F', 'es1-f')`;
    await sql`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST_E}::uuid, ${ORG_E}::uuid, 'ES1 E', 'es1.e@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb),
             (${CUST_F}::uuid, ${ORG_F}::uuid, 'ES1 F', 'es1.f@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await sql`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC_E}, ${ORG_E}, ${CUST_E}, 'SYNT-ES1-E', 'pro', 4, 'active'),
             (${LIC_F}, ${ORG_F}, ${CUST_F}, 'SYNT-ES1-F', 'pro', 4, 'active')`;
    await sql`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV_E1}::uuid, ${ORG_E}::uuid, ${CUST_E}::uuid, 'ES1 E1', 'pos', 'active', ${LIC_E}),
             (${DEV_E2}::uuid, ${ORG_E}::uuid, ${CUST_E}::uuid, 'ES1 E2', 'pos', 'active', ${LIC_E}),
             (${DEV_F1}::uuid, ${ORG_F}::uuid, ${CUST_F}::uuid, 'ES1 F1', 'pos', 'active', ${LIC_F})`;
    await sql`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG_E}::uuid, 'ES1 E', 'EUR', 'DE'), (${ORG_F}::uuid, 'ES1 F', 'EUR', 'DE')`;
    await sql`INSERT INTO employees (id, org_id, display_name, role, status)
      VALUES (${EMP_A}::uuid, ${ORG_E}::uuid, 'Ada Seller', 'CASHIER', 'active'),
             (${EMP_B}::uuid, ${ORG_E}::uuid, 'Ben Manager', 'MANAGER', 'active'),
             (${EMP_X}::uuid, ${ORG_F}::uuid, 'Xena Other', 'CASHIER', 'active')`;
    for (const [id, emp, dev, org] of [
      [SES_A_E1, EMP_A, DEV_E1, ORG_E],
      [SES_B_E1, EMP_B, DEV_E1, ORG_E],
      [SES_A_E2, EMP_A, DEV_E2, ORG_E],
      [SES_X_F1, EMP_X, DEV_F1, ORG_F],
    ] as const) {
      await sql`INSERT INTO employee_sessions (id, org_id, employee_id, device_id, issued_at, expires_at, token_hash)
        VALUES (${id}::uuid, ${org}::uuid, ${emp}::uuid, ${dev}::uuid, NOW() - interval '1 hour', NOW() + interval '1 hour', ${tokenHash(id)})`;
    }
  }, 60_000);

  afterAll(async () => {
    if (!sql) return;
    try {
      await cleanupIsolated();
      expect(await merchantFingerprint(), "merchant rows unchanged").toBe(merchantBefore);
    } finally {
      await sql.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("normal authenticated sale: Cloud records the verified seller (Portal + POS history)", async () => {
    const { receiptId, soldAt } = await sell(SES_A_E1, "Ada Seller");
    const s = await seller(receiptId);
    expect(s).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
    expect(s.event.event_id).toBe(saleCreatedEventId(receiptId));
    expect(s.event.device_id).toBe(DEV_E1);
    expect(new Date(s.event.occurred_at).toISOString()).toBe(soldAt);
    // No credential and no money in the attribution event.
    const json = JSON.stringify(s.event.payload);
    expect(json).not.toContain(TOKENS[SES_A_E1]);
    expect(json).not.toContain(tokenHash(SES_A_E1));
    const attribution = (s.event.payload as { attribution: Record<string, unknown> }).attribution;
    expect(Object.keys(s.event.payload)).toEqual(["attribution"]);
    expect(Object.keys(attribution).sort()).toEqual(
      ["deviceId", "displayName", "employeeId", "nameSource", "sessionId", "source", "stationCode"],
    );
    expect(attribution.nameSource).toBe("session_issued");
    expect(json).not.toMatch(/cents|amount|"proof"/i);

    const detail = await fetchPortalReceiptDetail(ORG_E, CUST_E, receiptId);
    expect(detail?.receipt.cashier).toBe("Ada Seller");
    const list = await fetchPortalReceiptsPage({ orgId: ORG_E, customerId: CUST_E, period: "today" });
    expect(list.receipts.find((r) => r.id === receiptId)?.cashier).toBe("Ada Seller");
    const history = await fetchPosReceiptHistoryPage({ orgId: ORG_E, period: "today", pageSize: 50 });
    expect(history.receipts.find((r) => r.cloudReceiptId === receiptId)?.employeeLabel).toBe("Ada Seller");
  });

  it("different employees on the same station keep their own sales", async () => {
    const a = await sell(SES_A_E1, "Ada Seller");
    const b = await sell(SES_B_E1, "Ben Manager");
    const a2 = await sell(SES_A_E1, "Ada Seller");
    expect((await seller(a.receiptId)).employeeId).toBe(EMP_A);
    expect((await seller(b.receiptId)).employeeId).toBe(EMP_B);
    expect((await seller(a2.receiptId)).employeeId).toBe(EMP_A);
  });

  it("offline sale with delayed sync after the session ended keeps the original seller", async () => {
    const ids = saleIds();
    const soldAt = new Date(Date.now() - 30 * 60 * 1000).toISOString(); // sold 30 min ago, offline
    const proof = attest(SES_A_E2, "Ada Seller", ids.localReceiptId, soldAt);
    // Ada signs out (session revoked) before the station is back online.
    await sql`UPDATE employee_sessions SET revoked_at = NOW() - interval '10 minutes', revocation_reason = 'logout' WHERE id = ${SES_A_E2}::uuid`;
    try {
      const receiptId = await ingest(E, DEV_E2, { ids, soldAt, soldBy: proof });
      expect(await seller(receiptId)).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
    } finally {
      await sql`UPDATE employee_sessions SET revoked_at = NULL, revocation_reason = NULL WHERE id = ${SES_A_E2}::uuid`;
    }
  });

  it("employee switch before sync: the syncing employee never replaces the seller", async () => {
    // Ada sells offline; Ben signs in on the same station; the queue syncs while Ben works.
    const ids = saleIds();
    const soldAt = new Date().toISOString();
    const adasProof = attest(SES_A_E1, "Ada Seller", ids.localReceiptId, soldAt);
    const bens = await sell(SES_B_E1, "Ben Manager");
    const adas = await ingest(E, DEV_E1, { ids, soldAt, soldBy: adasProof });
    expect((await seller(adas)).employeeId).toBe(EMP_A);
    expect((await seller(bens.receiptId)).employeeId).toBe(EMP_B);
  });

  it("employee rename and deactivation keep the name and id recorded at sale time", async () => {
    const ids = saleIds();
    const soldAt = new Date(Date.now() - 2 * 60 * 1000).toISOString(); // sold before the deactivation below
    const proof = attest(SES_A_E1, "Ada Seller", ids.localReceiptId, soldAt);
    await sql`UPDATE employees SET display_name = 'Ada Renamed', status = 'inactive', deactivated_at = NOW() WHERE id = ${EMP_A}::uuid`;
    try {
      const receiptId = await ingest(E, DEV_E1, { ids, soldAt, soldBy: proof });
      expect(await seller(receiptId)).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
      const earlier = await sell(SES_B_E1, "Ben Manager");
      await sql`UPDATE employees SET display_name = 'Ben Renamed' WHERE id = ${EMP_B}::uuid`;
      expect((await fetchPortalReceiptDetail(ORG_E, CUST_E, earlier.receiptId))?.receipt.cashier).toBe("Ben Manager");
      const snap = await loadReceiptSnapshotByIdentity(ORG_E, earlier.receiptId, DEV_E2);
      expect(snap.ok && snap.snapshot.employeeLabel).toBe("Ben Manager");
    } finally {
      await sql`UPDATE employees SET display_name = 'Ada Seller', status = 'active', deactivated_at = NULL WHERE id = ${EMP_A}::uuid`;
      await sql`UPDATE employees SET display_name = 'Ben Manager' WHERE id = ${EMP_B}::uuid`;
    }
  });

  it("duplicate and retried syncs keep exactly one seller; a retry cannot change it", async () => {
    const { receiptId, ids, soldAt } = await sell(SES_A_E1, "Ada Seller");
    await ingest(E, DEV_E1, { ids, soldAt, soldBy: attest(SES_A_E1, "Ada Seller", ids.localReceiptId, soldAt) });
    await ingest(E, DEV_E1, { ids, soldAt, soldBy: attest(SES_B_E1, "Ben Manager", ids.localReceiptId, soldAt) });
    await Promise.all([
      ingest(E, DEV_E1, { ids, soldAt, soldBy: attest(SES_B_E1, "Ben Manager", ids.localReceiptId, soldAt) }),
      ingest(E, DEV_E1, { ids, soldAt, soldBy: attest(SES_A_E1, "Ada Seller", ids.localReceiptId, soldAt) }),
    ]);
    const events = await createdEvents(receiptId);
    expect(events).toHaveLength(1);
    expect(events[0].actor).toBe("Ada Seller");
    const [{ n }] = await sql<{ n: string }[]>`SELECT count(*)::text n FROM pos_receipts WHERE org_id = ${ORG_E}::uuid AND local_receipt_id = ${ids.localReceiptId}`;
    expect(n).toBe("1");
  });

  it("cross-organization and other-device sessions are rejected; the sale itself is kept", async () => {
    const ids = saleIds();
    const soldAt = new Date().toISOString();
    const receiptId = await ingest(E, DEV_E1, { ids, soldAt, soldBy: attest(SES_X_F1, "Xena Other", ids.localReceiptId, soldAt) });
    expect(await createdEvents(receiptId)).toHaveLength(0);
    const ids2 = saleIds();
    const r2 = await ingest(E, DEV_E1, { ids: ids2, soldAt, soldBy: attest(SES_A_E2, "Ada Seller", ids2.localReceiptId, soldAt) });
    expect(await createdEvents(r2)).toHaveLength(0);
    const [row] = await sql<{ gross_cents: number }[]>`SELECT gross_cents FROM pos_receipts WHERE id = ${receiptId}::uuid`;
    expect(row.gross_cents).toBe(14000);
    expect((await fetchPortalReceiptDetail(ORG_E, CUST_E, receiptId))?.receipt.cashier).toBeNull();
  });

  it("unauthorized attribution: forged proofs, client employee ids and free-text created events are refused", async () => {
    const ids = saleIds();
    const soldAt = new Date().toISOString();
    const forged = attest(SES_A_E1, "Ada Seller", ids.localReceiptId, soldAt, SES_B_E1); // signed without Ada's token
    const r1 = await ingest(E, DEV_E1, { ids, soldAt, soldBy: { ...forged, employeeId: EMP_A } });
    expect(await createdEvents(r1)).toHaveLength(0);

    const ids2 = saleIds();
    const tampered = { ...attest(SES_B_E1, "Ben Manager", ids2.localReceiptId, soldAt), displayName: "Ada Seller" };
    const r2 = await ingest(E, DEV_E1, { ids: ids2, soldAt, soldBy: tampered });
    expect(await createdEvents(r2)).toHaveLength(0);

    // A device cannot assert the seller as free text.
    const result = await sync.processBatch(
      {
        deviceId: DEV_E1,
        licenseKey: "SYNT-ES1-E",
        batch: { batchId: randomUUID() },
        events: [
          {
            eventId: randomUUID(),
            type: "receipt_event",
            payload: { eventId: randomUUID(), eventType: "created", localReceiptId: ids.localReceiptId, occurredAt: soldAt, schemaVersion: 1, actor: "Mallory" },
          },
        ],
      },
      { orgId: ORG_E, customerId: CUST_E, deviceId: DEV_E1, licenseId: LIC_E },
    );
    expect(JSON.stringify(result)).toContain("created_event_server_only");
    expect(await createdEvents(r1)).toHaveLength(0);
  });

  it("a device cannot choose the seller name: without Cloud's name proof, Cloud's own name is recorded", async () => {
    // Ada's real session signs a sale under an arbitrary name, without a name proof.
    const ids = saleIds();
    const soldAt = new Date().toISOString();
    const r1 = await ingest(E, DEV_E1, { ids, soldAt, soldBy: attest(SES_A_E1, "Boss Mallory", ids.localReceiptId, soldAt, SES_A_E1, null) });
    expect(await seller(r1)).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
    expect(((await seller(r1)).event.payload as { attribution: { nameSource: string } }).attribution.nameSource).toBe("cloud_at_sync");

    // A real name proof issued for another name does not transfer to the arbitrary one.
    const ids2 = saleIds();
    const r2 = await ingest(E, DEV_E1, { ids: ids2, soldAt, soldBy: attest(SES_A_E1, "Boss Mallory", ids2.localReceiptId, soldAt, SES_A_E1, "Ada Seller") });
    expect(await seller(r2)).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });

    // Ben's name proof cannot be used inside Ada's session.
    const ids3 = saleIds();
    const bensProof = createSessionNameProof({ sessionId: SES_B_E1, employeeId: EMP_B, displayName: "Ben Manager" });
    const r3 = await ingest(E, DEV_E1, {
      ids: ids3,
      soldAt,
      soldBy: { ...attest(SES_A_E1, "Ben Manager", ids3.localReceiptId, soldAt, SES_A_E1, null), nameProof: bensProof },
    });
    expect(await seller(r3)).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
    for (const r of [r1, r2, r3]) expect(await createdEvents(r)).toHaveLength(1);
  });

  it("session end is strict: a sale dated after revocation or expiry gets no seller, but is kept", async () => {
    const revokedAt = new Date(Date.now() - 10 * 60 * 1000);
    await sql`UPDATE employee_sessions SET revoked_at = ${revokedAt}, revocation_reason = 'logout' WHERE id = ${SES_A_E2}::uuid`;
    try {
      // Sold 1 minute after the logout (inside any clock-skew tolerance): refused.
      const after = saleIds();
      const afterAt = new Date(revokedAt.getTime() + 60 * 1000).toISOString();
      const rAfter = await ingest(E, DEV_E2, { ids: after, soldAt: afterAt, soldBy: attest(SES_A_E2, "Ada Seller", after.localReceiptId, afterAt) });
      expect(await createdEvents(rAfter)).toHaveLength(0);
      const [kept] = await sql<{ gross_cents: number }[]>`SELECT gross_cents FROM pos_receipts WHERE id = ${rAfter}::uuid`;
      expect(kept?.gross_cents).toBeGreaterThan(0);
      // Sold 1 minute before the logout, synced now: keeps Ada.
      const before = saleIds();
      const beforeAt = new Date(revokedAt.getTime() - 60 * 1000).toISOString();
      const rBefore = await ingest(E, DEV_E2, { ids: before, soldAt: beforeAt, soldBy: attest(SES_A_E2, "Ada Seller", before.localReceiptId, beforeAt) });
      expect(await seller(rBefore)).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
    } finally {
      await sql`UPDATE employee_sessions SET revoked_at = NULL, revocation_reason = NULL WHERE id = ${SES_A_E2}::uuid`;
    }

    const expiredAt = new Date(Date.now() - 5 * 60 * 1000);
    await sql`UPDATE employee_sessions SET expires_at = ${expiredAt} WHERE id = ${SES_A_E2}::uuid`;
    try {
      const late = saleIds();
      const lateAt = new Date(expiredAt.getTime() + 1000).toISOString();
      const rLate = await ingest(E, DEV_E2, { ids: late, soldAt: lateAt, soldBy: attest(SES_A_E2, "Ada Seller", late.localReceiptId, lateAt) });
      expect(await createdEvents(rLate)).toHaveLength(0);
      const early = saleIds();
      const earlyAt = new Date(expiredAt.getTime() - 60 * 1000).toISOString();
      const rEarly = await ingest(E, DEV_E2, { ids: early, soldAt: earlyAt, soldBy: attest(SES_A_E2, "Ada Seller", early.localReceiptId, earlyAt) });
      expect((await seller(rEarly)).employeeId).toBe(EMP_A);
    } finally {
      await sql`UPDATE employee_sessions SET expires_at = NOW() + interval '1 hour' WHERE id = ${SES_A_E2}::uuid`;
    }
  });

  it("a sale dated after the employee's deactivation gets no seller even if a session was left open", async () => {
    const deactivatedAt = new Date(Date.now() - 5 * 60 * 1000);
    await sql`UPDATE employees SET status = 'inactive', deactivated_at = ${deactivatedAt} WHERE id = ${EMP_B}::uuid`;
    try {
      const after = saleIds();
      const afterAt = new Date(deactivatedAt.getTime() + 60 * 1000).toISOString();
      const rAfter = await ingest(E, DEV_E1, { ids: after, soldAt: afterAt, soldBy: attest(SES_B_E1, "Ben Manager", after.localReceiptId, afterAt) });
      expect(await createdEvents(rAfter)).toHaveLength(0);
      const before = saleIds();
      const beforeAt = new Date(deactivatedAt.getTime() - 60 * 1000).toISOString();
      const rBefore = await ingest(E, DEV_E1, { ids: before, soldAt: beforeAt, soldBy: attest(SES_B_E1, "Ben Manager", before.localReceiptId, beforeAt) });
      expect(await seller(rBefore)).toMatchObject({ name: "Ben Manager", employeeId: EMP_B });
    } finally {
      await sql`UPDATE employees SET status = 'active', deactivated_at = NULL WHERE id = ${EMP_B}::uuid`;
    }
  });

  // Optional end-to-end case: sync events produced by the real POS checkout code
  // (Caisty-Pos buildSaleSyncEvents + createSaleAttestation, synthetic session
  // SES_A_E1) are sent through request validation and ingestion exactly as the
  // /pos/sync/batch route does after device authentication.
  const POS_FIXTURE = process.env.ES1_POS_FIXTURE || "/tmp/es1-e2e.json";
  it.skipIf(!existsSync(POS_FIXTURE))("POS-generated sale payload → validated → server-authored created event", async () => {
    const fixture = JSON.parse(readFileSync(POS_FIXTURE, "utf8")) as {
      localReceiptId: string;
      events: Array<{ syncEventId: string; type: string; payload: Record<string, unknown> }>;
    };
    const receiptEvent = fixture.events.find((e) => e.type === "receipt");
    const soldBy = receiptEvent?.payload.soldBy as Record<string, unknown> | undefined;
    expect(soldBy, "POS sent an attestation").toBeTruthy();
    // The POS session store holds the name proof Cloud returned at login.
    soldBy!.nameProof = createSessionNameProof({ sessionId: SES_A_E1, employeeId: EMP_A, displayName: "Ada Seller" });
    const body = {
      deviceId: DEV_E1,
      licenseKey: "SYNT-ES1-E",
      batch: { batchId: randomUUID(), sequence: 1 },
      events: fixture.events.map((e) => ({ eventId: e.syncEventId, type: e.type, payload: e.payload })),
    };
    const validated = validateSyncBatchRequest(body);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const validatedReceipt = validated.request.events.find((e) => e.type === "receipt");
    expect((validatedReceipt?.payload as { soldBy?: unknown }).soldBy).toBeTruthy();
    await sync.processBatch(validated.request, { orgId: ORG_E, customerId: CUST_E, deviceId: DEV_E1, licenseId: LIC_E });
    const [row] = await sql<{ id: string; gross_cents: number }[]>`
      SELECT id, gross_cents FROM pos_receipts WHERE org_id = ${ORG_E}::uuid AND local_receipt_id = ${fixture.localReceiptId}`;
    expect(row?.gross_cents).toBe(700);
    const s = await seller(row.id);
    expect(s).toMatchObject({ name: "Ada Seller", employeeId: EMP_A });
    expect((s.event.payload as { attribution: { nameSource: string } }).attribution.nameSource).toBe("session_issued");
    const history = await fetchPosReceiptHistoryPage({ orgId: ORG_E, period: "today", pageSize: 50 });
    expect(history.receipts.find((r) => r.cloudReceiptId === row.id)?.employeeLabel).toBe("Ada Seller");
    expect((await fetchPortalReceiptDetail(ORG_E, CUST_E, row.id))?.receipt.cashier).toBe("Ada Seller");
  });

  it("historical receipts without attribution stay explicitly unknown", async () => {
    const receiptId = await ingest(E, DEV_E1);
    expect(await createdEvents(receiptId)).toHaveLength(0);
    expect((await fetchPortalReceiptDetail(ORG_E, CUST_E, receiptId))?.receipt.cashier).toBeNull();
    const history = await fetchPosReceiptHistoryPage({ orgId: ORG_E, period: "today", pageSize: 50 });
    expect(history.receipts.find((r) => r.cloudReceiptId === receiptId)?.employeeLabel).toBeNull();
    const snap = await loadReceiptSnapshotByIdentity(ORG_E, receiptId, DEV_E2);
    expect(snap.ok && snap.snapshot.employeeLabel).toBeNull();
  });

  it("cross-station receipt snapshot carries the same verified seller as list and detail; no cross-org leak", async () => {
    const { receiptId } = await sell(SES_A_E1, "Ada Seller");
    const history = await fetchPosReceiptHistoryPage({ orgId: ORG_E, period: "today", pageSize: 50 });
    const listSeller = history.receipts.find((r) => r.cloudReceiptId === receiptId)?.employeeLabel;
    // Opened on the selling station and on another station of the same organization.
    for (const device of [DEV_E1, DEV_E2]) {
      const snap = await loadReceiptSnapshotByIdentity(ORG_E, receiptId, device);
      expect(snap.ok && snap.snapshot.employeeLabel).toBe("Ada Seller");
      expect(snap.ok && snap.snapshot.employeeLabel).toBe(listSeller);
    }
    expect((await fetchPortalReceiptDetail(ORG_E, CUST_E, receiptId))?.receipt.cashier).toBe("Ada Seller");
    // Another organization's station cannot load it at all.
    const foreign = await loadReceiptSnapshotByIdentity(ORG_F, receiptId, DEV_F1);
    expect(foreign.ok).toBe(false);
    expect(await createdEvents(receiptId)).toHaveLength(1);
  });

  it("original cashier stays separate from the employee who refunds", async () => {
    const { receiptId } = await sell(SES_A_E1, "Ada Seller");
    const refund = await executePosLineRefund({
      orgId: ORG_E,
      deviceId: DEV_E1,
      receiptId,
      idempotencyKey: randomUUID(),
      reasonCode: "customer_request",
      refundPaymentMethod: "card",
      lines: [{ lineIndex: 0, qty: 1 }],
      grant: { typ: "pos_refund_grant", scope: "refund.execute", customerId: CUST_E, orgId: ORG_E, deviceId: DEV_E1 },
      employee: { employeeId: EMP_B, displayName: "Ben Manager", permissions: ["refunds.partial", "refunds.full"] },
    });
    expect(refund.ok).toBe(true);
    const events = await sql<{ event_type: string; occurred_at: Date; payload: Record<string, unknown> }[]>`
      SELECT event_type, occurred_at, payload FROM pos_receipt_events WHERE receipt_id = ${receiptId}::uuid ORDER BY occurred_at, created_at
    `;
    expect(events.map((e) => e.event_type)).toEqual(["created", "partial_refund"]);
    expect(events[1].payload.actorEmployeeId).toBe(EMP_B);
    expect((await seller(receiptId)).employeeId).toBe(EMP_A);
    const detail = await fetchPortalReceiptDetail(ORG_E, CUST_E, receiptId);
    expect(detail?.receipt.cashier).toBe("Ada Seller");
    const history = await fetchPosReceiptHistoryPage({ orgId: ORG_E, period: "today", pageSize: 50 });
    const item = history.receipts.find((r) => r.cloudReceiptId === receiptId);
    expect(item?.employeeLabel).toBe("Ada Seller");
    expect(item?.refundedGrossMinor).toBe(7000);
  });

  it("attribution changes no financial value: same sale with and without a seller is identical", async () => {
    const plain = await ingest(E, DEV_E1, { qty: 3, unit: 3337 });
    const signed = (await (async () => {
      const ids = saleIds();
      const soldAt = new Date().toISOString();
      return ingest(E, DEV_E1, { ids, soldAt, qty: 3, unit: 3337, soldBy: attest(SES_A_E1, "Ada Seller", ids.localReceiptId, soldAt) });
    })());
    const pick = (id: string) => sql<Record<string, unknown>[]>`
      SELECT r.net_cents, r.tax_cents, r.gross_cents, r.currency, r.status, r.fiscal_status,
             r.financial_calculation_version, r.receipt_number,
             (SELECT json_agg(json_build_object('m', p.method, 'a', p.amount_cents, 'c', p.currency)) FROM pos_sale_payments p
               WHERE p.org_id = r.org_id AND p.local_receipt_id = r.local_receipt_id) AS payments,
             (SELECT json_agg(json_build_object('g', l.final_gross_cents, 't', l.tax_cents, 'n', l.net_cents, 'q', l.quantity) ORDER BY l.line_index)
               FROM pos_receipt_original_lines l WHERE l.receipt_id = r.id) AS lines,
             (SELECT o.total_cents FROM pos_orders o WHERE o.org_id = r.org_id AND o.device_id = r.device_id AND o.local_order_id = r.local_order_id) AS order_total
      FROM pos_receipts r WHERE r.id = ${id}::uuid`;
    const [a] = await pick(plain);
    const [b] = await pick(signed);
    expect(b).toEqual(a);
    expect(a.gross_cents).toBe(10011);
    expect(await createdEvents(plain)).toHaveLength(0);
    expect(await createdEvents(signed)).toHaveLength(1);
  });
});
