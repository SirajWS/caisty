import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadPosFinancialReportingBundle } from "../../lib/portalFinancialReportingLoad.js";
import { PosSyncService } from "../PosSyncService.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";

/**
 * REPORTS.PRODUCT.IDENTITY.1 — sale line catalog product identity through the
 * real validator + sync service against PostgreSQL with migration 053.
 * Synthetic organizations only, removed afterwards; every merchant row is
 * fingerprinted before and after and must be identical.
 *
 * DATABASE_URL         = caisty_app (as the API connects)
 * FIXTURE_DATABASE_URL = privileged role for fixtures
 * Skipped unless CAISTY_PG_INTEGRATION=1. Refuses the shared staging host.
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";

const ORG_A = "0d1a0001-aaaa-4aa1-8a01-00000d1a0a01";
const ORG_B = "0d1a0002-bbbb-4bb1-8b01-00000d1a0b01";
const CUST_A = "0d1a0003-aaaa-4aa1-8a01-00000d1a0a01";
const CUST_B = "0d1a0004-bbbb-4bb1-8b01-00000d1a0b01";
const LIC_A = "0d1a0005-aaaa-4aa1-8a01-00000d1a0a01";
const LIC_B = "0d1a0006-bbbb-4bb1-8b01-00000d1a0b01";
const DEV_A1 = "0d1a0007-aaaa-4aa1-8a01-00000d1a0a01";
const DEV_A2 = "0d1a0008-aaaa-4aa1-8a01-00000d1a0a01";
const DEV_B1 = "0d1a0009-bbbb-4bb1-8b01-00000d1a0b01";
const CAT_A = "0d1a000a-aaaa-4aa1-8a01-00000d1a0a01";
const CAT_B = "0d1a000b-bbbb-4bb1-8b01-00000d1a0b01";
const PROD_A = "0d1a000c-aaaa-4aa1-8a01-00000d1a0a01";
const PROD_A_DELETED = "0d1a000d-aaaa-4aa1-8a01-00000d1a0a01";
const PROD_B = "0d1a000e-bbbb-4bb1-8b01-00000d1a0b01";
const ISOLATED = [ORG_A, ORG_B];

type Org = { orgId: string; customerId: string; licenseId: string; key: string };
const A: Org = { orgId: ORG_A, customerId: CUST_A, licenseId: LIC_A, key: "SYNT-PI1-A" };
const B: Org = { orgId: ORG_B, customerId: CUST_B, licenseId: LIC_B, key: "SYNT-PI1-B" };

type SaleLine = { sku: string; name: string; catalogProductId?: unknown };

describe.skipIf(!LIVE)("REPORTS.PRODUCT.IDENTITY.1 against PostgreSQL (053)", () => {
  let fixture: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;
  let fixtureReady = false;
  let merchantBefore = "";
  const sync = new PosSyncService();
  let seq = 0;

  async function merchantFingerprint(): Promise<string> {
    const rows = await fixture<{ t: string; n: string; h: string }[]>`
      SELECT 'receipts' t, count(*)::text n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), '')) h
        FROM pos_receipts x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'original_lines', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_original_lines x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'payments', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_sale_payments x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'events', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM pos_receipt_events x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
      UNION ALL SELECT 'catalog', count(*)::text, md5(coalesce(string_agg(md5(x::text), '' ORDER BY x.id), ''))
        FROM catalog_products x WHERE x.org_id <> ALL(${ISOLATED}::uuid[])
    `;
    return rows.map((r) => `${r.t}:${r.n}:${r.h}`).join("|");
  }

  async function cleanup() {
    // Receipt events / original lines go by the pos_receipts cascade (append-only after 054).
    for (const orgId of ISOLATED) {
      for (const table of ["pos_sale_payments", "pos_order_lines", "pos_receipts", "pos_orders", "pos_sync_events", "pos_sync_batches", "idempotency_keys", "devices", "catalog_products", "catalog_categories"]) {
        await fixture.unsafe(`DELETE FROM ${table} WHERE org_id = $1::uuid`, [orgId]);
      }
    }
    await fixture`DELETE FROM licenses WHERE id IN (${LIC_A}, ${LIC_B})`;
    await fixture`DELETE FROM business_profiles WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await fixture`DELETE FROM customers WHERE id IN (${CUST_A}::uuid, ${CUST_B}::uuid)`;
    await fixture`DELETE FROM orgs WHERE id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
  }

  /** One version-2 sale (7.00 EUR per line, 19 % VAT included). */
  async function ingest(org: Org, deviceId: string, lines: SaleLine[], opts: { localReceiptId?: string; soldAt?: string } = {}) {
    const stamp = `${Date.now()}-${++seq}`;
    const localReceiptId = opts.localReceiptId ?? `pi1-rcpt-${stamp}`;
    const soldAt = opts.soldAt ?? new Date().toISOString();
    const originalLines = lines.map((line, lineIndex) => ({
      lineIndex, originalLineId: `${localReceiptId}-l${lineIndex}`, sku: line.sku, productName: line.name,
      ...(line.catalogProductId !== undefined ? { catalogProductId: line.catalogProductId } : {}),
      quantity: 1, unitPriceCents: 700, preDiscountGrossCents: 700, itemDiscountCents: 0, cartDiscountCents: 0,
      finalGrossCents: 700, taxCents: 112, netCents: 588, taxRateBps: 1900,
    }));
    const gross = 700 * lines.length;
    const validated = validateSyncBatchRequest({
      deviceId,
      licenseKey: org.key,
      batch: { batchId: randomUUID(), sequence: 1 },
      events: [
        {
          eventId: randomUUID(),
          type: "receipt",
          payload: {
            localReceiptId, localOrderId: `ord-${localReceiptId}`, netCents: 588 * lines.length, taxCents: 112 * lines.length,
            grossCents: gross, currency: "EUR", soldAt, fiscalStatus: "pending", financialCalculationVersion: 2, originalLines,
          },
        },
        {
          eventId: randomUUID(),
          type: "payment",
          payload: {
            localPaymentId: `${localReceiptId}-pay`, localOrderId: `ord-${localReceiptId}`, localReceiptId,
            method: "cash", amountCents: gross, currency: "EUR", paidAt: soldAt,
          },
        },
      ],
    });
    if (!validated.ok) throw new Error(`invalid batch: ${JSON.stringify(validated)}`);
    const result = await sync.processBatch(validated.request, { orgId: org.orgId, customerId: org.customerId, deviceId, licenseId: org.licenseId });
    const rows = await fixture<{ id: string }[]>`
      SELECT id FROM pos_receipts WHERE org_id = ${org.orgId}::uuid AND device_id = ${deviceId}::uuid AND local_receipt_id = ${localReceiptId}`;
    expect(rows.length, `sale accepted: ${JSON.stringify(result)}`).toBe(1);
    return { receiptId: rows[0].id, localReceiptId, soldAt, result };
  }

  async function storedLines(receiptId: string) {
    return fixture<{ line_index: number; sku: string | null; catalog_product_id: string | null; final_gross_cents: number }[]>`
      SELECT line_index, sku, catalog_product_id, final_gross_cents FROM pos_receipt_original_lines
      WHERE receipt_id = ${receiptId}::uuid ORDER BY line_index`;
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
    const [col] = await fixture<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_name = 'pos_receipt_original_lines' AND column_name = 'catalog_product_id'`;
    expect(col.n, "migration 053 applied").toBe(1);
    await cleanup();
    merchantBefore = await merchantFingerprint();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${ORG_A}::uuid, 'PI1 A', 'pi1-a'), (${ORG_B}::uuid, 'PI1 B', 'pi1-b')`;
    await fixture`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST_A}::uuid, ${ORG_A}::uuid, 'PI1 A', 'pi1.a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb),
             (${CUST_B}::uuid, ${ORG_B}::uuid, 'PI1 B', 'pi1.b@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await fixture`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC_A}, ${ORG_A}, ${CUST_A}, ${A.key}, 'pro', 4, 'active'), (${LIC_B}, ${ORG_B}, ${CUST_B}, ${B.key}, 'pro', 4, 'active')`;
    await fixture`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV_A1}::uuid, ${ORG_A}::uuid, ${CUST_A}::uuid, 'PI1 A1', 'pos', 'active', ${LIC_A}),
             (${DEV_A2}::uuid, ${ORG_A}::uuid, ${CUST_A}::uuid, 'PI1 A2', 'pos', 'active', ${LIC_A}),
             (${DEV_B1}::uuid, ${ORG_B}::uuid, ${CUST_B}::uuid, 'PI1 B1', 'pos', 'active', ${LIC_B})`;
    await fixture`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG_A}::uuid, 'PI1 A', 'EUR', 'DE'), (${ORG_B}::uuid, 'PI1 B', 'EUR', 'DE')`;
    await fixture`INSERT INTO catalog_categories (id, org_id, name)
      VALUES (${CAT_A}::uuid, ${ORG_A}::uuid, 'PI1 Food'), (${CAT_B}::uuid, ${ORG_B}::uuid, 'PI1 Food')`;
    await fixture`INSERT INTO catalog_products (id, org_id, category_id, name, price_cents, currency, tax_rate_bps, deleted_at)
      VALUES (${PROD_A}::uuid, ${ORG_A}::uuid, ${CAT_A}::uuid, 'Burger', 700, 'EUR', 1900, NULL),
             (${PROD_A_DELETED}::uuid, ${ORG_A}::uuid, ${CAT_A}::uuid, 'Old soup', 700, 'EUR', 1900, NOW()),
             (${PROD_B}::uuid, ${ORG_B}::uuid, ${CAT_B}::uuid, 'Burger', 700, 'EUR', 1900, NULL)`;
  }, 60_000);

  afterAll(async () => {
    try {
      if (fixtureReady) {
        await cleanup();
        expect(await merchantFingerprint(), "merchant rows unchanged").toBe(merchantBefore);
      }
    } finally {
      await app?.end({ timeout: 2 }).catch(() => undefined);
      await fixture?.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("stores the same catalog id from two registers with different local skus", async () => {
    const one = await ingest(A, DEV_A1, [{ sku: "p_dev1aaa", name: "Burger", catalogProductId: PROD_A }]);
    const two = await ingest(A, DEV_A2, [{ sku: "p_dev2zzz", name: "Burger", catalogProductId: PROD_A.toUpperCase() }]);
    expect(await storedLines(one.receiptId)).toEqual([
      { line_index: 0, sku: "p_dev1aaa", catalog_product_id: PROD_A, final_gross_cents: 700 },
    ]);
    expect(await storedLines(two.receiptId)).toEqual([
      { line_index: 0, sku: "p_dev2zzz", catalog_product_id: PROD_A, final_gross_cents: 700 },
    ]);
  });

  it("stores NULL and still accepts the sale for cross-organization, unknown, malformed and missing ids", async () => {
    const sale = await ingest(A, DEV_A1, [
      { sku: "p_x1", name: "Foreign", catalogProductId: PROD_B },
      { sku: "p_x2", name: "Unknown", catalogProductId: randomUUID() },
      { sku: "p_x3", name: "Malformed", catalogProductId: "p_x3" },
      { sku: "p_x4", name: "Old POS" },
      { sku: "p_x5", name: "Local only", catalogProductId: null },
    ]);
    const lines = await storedLines(sale.receiptId);
    expect(lines.map((l) => [l.sku, l.catalog_product_id])).toEqual([
      ["p_x1", null], ["p_x2", null], ["p_x3", null], ["p_x4", null], ["p_x5", null],
    ]);
    const [receipt] = await fixture<{ gross_cents: number; net_cents: number; tax_cents: number }[]>`
      SELECT gross_cents, net_cents, tax_cents FROM pos_receipts WHERE id = ${sale.receiptId}::uuid`;
    expect(receipt).toEqual({ gross_cents: 3500, net_cents: 2940, tax_cents: 560 });
  });

  it("a product of another organization is never linked (org B sells its own product id; org A's id is rejected there)", async () => {
    const own = await ingest(B, DEV_B1, [{ sku: "p_b1", name: "Burger", catalogProductId: PROD_B }]);
    const foreign = await ingest(B, DEV_B1, [{ sku: "p_b2", name: "Burger", catalogProductId: PROD_A }]);
    expect((await storedLines(own.receiptId))[0].catalog_product_id).toBe(PROD_B);
    expect((await storedLines(foreign.receiptId))[0].catalog_product_id).toBeNull();
  });

  it("keeps the identity of a soft-deleted product of the same organization", async () => {
    const sale = await ingest(A, DEV_A1, [{ sku: "p_soup", name: "Old soup", catalogProductId: PROD_A_DELETED }]);
    expect((await storedLines(sale.receiptId))[0].catalog_product_id).toBe(PROD_A_DELETED);
  });

  it("stores the id at insert only: a resend with another id is a duplicate and changes nothing", async () => {
    const first = await ingest(A, DEV_A1, [{ sku: "p_dev1aaa", name: "Burger", catalogProductId: PROD_A }]);
    const again = await ingest(A, DEV_A1, [{ sku: "p_dev1aaa", name: "Burger", catalogProductId: PROD_A_DELETED }], {
      localReceiptId: first.localReceiptId,
      soldAt: first.soldAt,
    });
    expect(again.receiptId).toBe(first.receiptId);
    expect((again.result as { failed?: unknown[] }).failed ?? []).toEqual([]);
    expect((await storedLines(first.receiptId))[0].catalog_product_id).toBe(PROD_A);
  });

  it("the reporting loader reads the catalog identity and keeps every receipt total", async () => {
    const bundle = await loadPosFinancialReportingBundle({
      orgId: ORG_A,
      customerId: CUST_A,
      period: "all_time",
    });
    const [sum] = await fixture<{ gross: number; n: number }[]>`
      SELECT coalesce(sum(gross_cents), 0)::int AS gross, count(*)::int AS n FROM pos_receipts WHERE org_id = ${ORG_A}::uuid`;
    expect(bundle.aggregation.original.grossMinor).toBe(sum.gross);
    const productGross = bundle.aggregation.products.reduce((acc, p) => acc + p.originalGrossMinor, 0);
    expect(productGross).toBe(sum.gross);
  });
});
