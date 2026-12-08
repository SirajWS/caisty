import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fetchPortalReceiptDetail } from "../../lib/portalReceiptsPage.js";
import {
  loadReceiptAsset,
  loadReceiptPresentations,
  parseReceiptAssetDataUrl,
  receiptPresentationStorageAvailable,
  setReceiptPresentationStorageAvailableForTests,
  storeReceiptAssetOnce,
} from "../../lib/receiptPresentation.js";
import { loadReceiptSnapshotByIdentity } from "../../lib/receiptSnapshot.js";
import { PosPullService } from "../PosPullService.js";
import { PosSyncService } from "../PosSyncService.js";
import { validateSyncBatchRequest } from "../validateSyncBatch.js";

/**
 * RECEIPT.PRESENTATION.CLOUD.1 — the real sync / read code against a database
 * that has migration 049. DISPOSABLE DATABASES ONLY: it runs only with
 * CAISTY_PG_049_DISPOSABLE=1, refuses the staging database host and requires
 * the 049 tables (staging does not have them until approval).
 *
 * DATABASE_URL         = caisty_app (as the API connects)
 * FIXTURE_DATABASE_URL = privileged role for fixtures
 */
const LIVE = process.env.CAISTY_PG_049_DISPOSABLE === "1";

const ORG_A = "0c1a0001-aaaa-4aa1-8a01-0000000c1a01";
const ORG_B = "0c1a0002-bbbb-4bb1-8b01-0000000c1b01";
const CUST_A = "0c1a0003-aaaa-4aa1-8a01-0000000c1a01";
const CUST_B = "0c1a0004-bbbb-4bb1-8b01-0000000c1b01";
const LIC_A = "0c1a0005-aaaa-4aa1-8a01-0000000c1a01";
const LIC_B = "0c1a0006-bbbb-4bb1-8b01-0000000c1b01";
const DEV_A1 = "0c1a0007-aaaa-4aa1-8a01-0000000c1a01";
const DEV_A2 = "0c1a0008-aaaa-4aa1-8a01-0000000c1a01";
const DEV_B1 = "0c1a0009-bbbb-4bb1-8b01-0000000c1b01";

type Org = { orgId: string; customerId: string; licenseId: string; key: string };
const A: Org = { orgId: ORG_A, customerId: CUST_A, licenseId: LIC_A, key: "SYNT-RPC1-A" };
const B: Org = { orgId: ORG_B, customerId: CUST_B, licenseId: LIC_B, key: "SYNT-RPC1-B" };

const PNG_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_SHA = "624fc0a006e31b1610bb226be8b1a87911b9c54a390e789e1f30c2517d64db19";

function presentation(brand: string, extra: Record<string, unknown> = {}) {
  return {
    v: 1,
    issuer: { brand, legalName: `${brand} SARL`, addressLine1: "12 Rue de Carthage", postalCode: "1000", city: "Tunis", country: "TN", vatId: "1234567/A/M/000" },
    branding: { logoSha256: PNG_SHA, footerNote: "Merci — شكرا", footerQrMode: "auto", footerImageSha256: PNG_SHA },
    station: { code: "K19", name: "Caisse secondaire" },
    queueNumber: 5,
    ...extra,
  };
}

describe.skipIf(!LIVE)("RECEIPT.PRESENTATION.CLOUD.1 against a disposable 049 database", () => {
  let fixture: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;
  let fixtureReady = false;
  const sync = new PosSyncService();
  const pull = new PosPullService();
  let seq = 0;

  /** One sale through the real validator + sync service. Returns the Cloud receipt id. */
  async function ingest(org: Org, deviceId: string, opts: { localReceiptId?: string; presentation?: unknown; eventIds?: string[] } = {}) {
    const stamp = `${Date.now()}-${++seq}`;
    const localReceiptId = opts.localReceiptId ?? `rpc1-rcpt-${stamp}`;
    const localOrderId = `ord-${localReceiptId}`;
    const soldAt = new Date().toISOString();
    const [e1, e2] = opts.eventIds ?? [randomUUID(), randomUUID()];
    const validated = validateSyncBatchRequest({
      deviceId,
      licenseKey: org.key,
      batch: { batchId: randomUUID(), sequence: 1 },
      events: [
        {
          eventId: e1,
          type: "order",
          payload: {
            localOrderId, status: "closed", totalCents: 27000, currency: "TND", soldAt,
            lines: [{ lineIndex: 0, productName: "RPC1 Item", sku: "RPC1", quantity: 1, unitPriceCents: 27000, lineTotalCents: 27000, taxRateBps: 1900 }],
          },
        },
        {
          eventId: e2,
          type: "receipt",
          payload: {
            localReceiptId, localOrderId, netCents: 21870, taxCents: 5130, grossCents: 27000, currency: "TND", soldAt,
            fiscalStatus: "pending",
            ...(opts.presentation !== undefined ? { presentation: opts.presentation } : {}),
          },
        },
      ],
    });
    if (!validated.ok) throw new Error(`invalid batch: ${JSON.stringify(validated)}`);
    await sync.processBatch(validated.request, { orgId: org.orgId, customerId: org.customerId, deviceId, licenseId: org.licenseId });
    const rows = await fixture<{ id: string }[]>`
      SELECT id FROM pos_receipts WHERE org_id = ${org.orgId}::uuid AND device_id = ${deviceId}::uuid AND local_receipt_id = ${localReceiptId}`;
    expect(rows.length, "exactly one receipt").toBe(1);
    return { receiptId: rows[0].id, localReceiptId, eventIds: [e1, e2] };
  }

  async function storedRows(receiptId: string) {
    return fixture<{ snapshot: Record<string, unknown>; source_device_id: string }[]>`
      SELECT snapshot, source_device_id FROM pos_receipt_presentation_snapshots WHERE receipt_id = ${receiptId}::uuid`;
  }

  async function totals(receiptId: string) {
    const [row] = await fixture<{ net_cents: number; tax_cents: number; gross_cents: number }[]>`
      SELECT net_cents, tax_cents, gross_cents FROM pos_receipts WHERE id = ${receiptId}::uuid`;
    return [row.net_cents, row.tax_cents, row.gross_cents];
  }

  async function pulled(deviceId: string, org: Org, receiptId: string) {
    const res = await pull.pullChanges(
      {
        schemaVersion: 1, deviceId, licenseKey: org.key, limit: 500,
        cursors: { orders: null, receipts: null, payments: null, receiptEvents: null, shifts: null, channels: null },
      } as never,
      { orgId: org.orgId, customerId: org.customerId, deviceId, licenseId: org.licenseId } as never,
    );
    return res.changes.receipts.find((r) => r.id === receiptId) ?? null;
  }

  async function cleanup() {
    // Whole synthetic organizations only; presentation rows go by ON DELETE CASCADE.
    for (const orgId of [ORG_A, ORG_B]) {
      // RECEIPT.IMMUTABILITY.DB.1 (054): receipt events / original lines go by the pos_receipts cascade.
      for (const table of ["pos_sale_payments", "pos_order_lines", "pos_receipts", "pos_orders", "pos_sync_events", "pos_sync_batches", "idempotency_keys", "devices"]) {
        await fixture.unsafe(`DELETE FROM ${table} WHERE org_id = $1::uuid`, [orgId]);
      }
    }
    await fixture`DELETE FROM licenses WHERE id IN (${LIC_A}, ${LIC_B})`;
    await fixture`DELETE FROM business_profiles WHERE org_id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
    await fixture`DELETE FROM customers WHERE id IN (${CUST_A}::uuid, ${CUST_B}::uuid)`;
    await fixture`DELETE FROM orgs WHERE id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
  }

  beforeAll(async () => {
    const appUrl = process.env.DATABASE_URL || "";
    const fixtureUrl = process.env.FIXTURE_DATABASE_URL || "";
    if (!appUrl || !fixtureUrl) throw new Error("DATABASE_URL and FIXTURE_DATABASE_URL are required");
    for (const url of [appUrl, fixtureUrl]) {
      if (/@caisty-postgres[:/]/.test(url)) throw new Error("Refusing the staging database host: disposable databases only");
    }
    fixture = postgres(fixtureUrl, { max: 2, connect_timeout: 8, onnotice: () => {} });
    fixtureReady = true;
    app = postgres(appUrl, { max: 2, connect_timeout: 8, onnotice: () => {} });
    const [role] = await app<{ r: string }[]>`SELECT current_user AS r`;
    expect(role.r, "the API role").toBe("caisty_app");
    setReceiptPresentationStorageAvailableForTests(null);
    expect(await receiptPresentationStorageAvailable(), "049 tables present").toBe(true);
    await cleanup();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${ORG_A}::uuid, 'RPC1 A', 'rpc1-a'), (${ORG_B}::uuid, 'RPC1 B', 'rpc1-b')`;
    await fixture`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST_A}::uuid, ${ORG_A}::uuid, 'RPC1 A', 'rpc1.a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb),
             (${CUST_B}::uuid, ${ORG_B}::uuid, 'RPC1 B', 'rpc1.b@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    await fixture`INSERT INTO licenses (id, org_id, customer_id, key, plan, max_devices, status)
      VALUES (${LIC_A}, ${ORG_A}, ${CUST_A}, ${A.key}, 'pro', 4, 'active'), (${LIC_B}, ${ORG_B}, ${CUST_B}, ${B.key}, 'pro', 4, 'active')`;
    await fixture`INSERT INTO devices (id, org_id, customer_id, name, type, status, license_id)
      VALUES (${DEV_A1}::uuid, ${ORG_A}::uuid, ${CUST_A}::uuid, 'RPC1 A1', 'pos', 'active', ${LIC_A}),
             (${DEV_A2}::uuid, ${ORG_A}::uuid, ${CUST_A}::uuid, 'RPC1 A2', 'pos', 'active', ${LIC_A}),
             (${DEV_B1}::uuid, ${ORG_B}::uuid, ${CUST_B}::uuid, 'RPC1 B1', 'pos', 'active', ${LIC_B})`;
    await fixture`INSERT INTO business_profiles (org_id, company_name, currency, country)
      VALUES (${ORG_A}::uuid, 'Profile Today A', 'TND', 'TN'), (${ORG_B}::uuid, 'Profile Today B', 'TND', 'TN')`;
  }, 60_000);

  afterAll(async () => {
    try {
      if (fixtureReady) await cleanup();
    } finally {
      await app?.end({ timeout: 2 }).catch(() => undefined);
      await fixture?.end({ timeout: 2 }).catch(() => undefined);
    }
  }, 60_000);

  it("stores the original presentation once and every read path returns it (other station, pull, snapshot API, Portal)", async () => {
    const sale = await ingest(A, DEV_A1, { presentation: presentation("Staging Siraj") });
    const rows = await storedRows(sale.receiptId);
    expect(rows).toHaveLength(1);
    expect(rows[0].source_device_id).toBe(DEV_A1);
    expect(await totals(sale.receiptId)).toEqual([21870, 5130, 27000]);

    // Another station of the same organization.
    const snap = await loadReceiptSnapshotByIdentity(ORG_A, sale.receiptId, DEV_A2);
    expect(snap.ok).toBe(true);
    if (!snap.ok) return;
    expect(snap.snapshot.presentation).toMatchObject({
      issuer: { brand: "Staging Siraj", vatId: "1234567/A/M/000" },
      branding: { logoSha256: PNG_SHA, footerImageSha256: PNG_SHA, footerNote: "Merci — شكرا" },
      station: { code: "K19", name: "Caisse secondaire" },
      queueNumber: 5,
    });
    expect(JSON.stringify(snap.snapshot.presentation)).not.toMatch(/cents|amount|soldBy|cashier/i);

    const fromPull = await pulled(DEV_A2, A, sale.receiptId);
    expect(fromPull?.presentation?.issuer.brand).toBe("Staging Siraj");

    const detail = await fetchPortalReceiptDetail(ORG_A, CUST_A, sale.receiptId);
    expect(detail?.receipt.presentation?.issuer.brand).toBe("Staging Siraj");
    expect(detail?.receipt.presentation?.station?.code).toBe("K19");
  });

  it("company / logo / footer changes after checkout do not change the stored presentation", async () => {
    const sale = await ingest(A, DEV_A1, { presentation: presentation("Before Rename") });
    await fixture`UPDATE business_profiles SET company_name = 'After Rename' WHERE org_id = ${ORG_A}::uuid`;
    const snap = await loadReceiptSnapshotByIdentity(ORG_A, sale.receiptId, DEV_A2);
    expect(snap.ok && snap.snapshot.presentation?.issuer.brand).toBe("Before Rename");
    const detail = await fetchPortalReceiptDetail(ORG_A, CUST_A, sale.receiptId);
    expect(detail?.receipt.presentation?.issuer.brand).toBe("Before Rename");
  });

  it("duplicate sync (same events, then a retry with a different presentation) never overwrites", async () => {
    const first = await ingest(A, DEV_A1, { presentation: presentation("Original") });
    await ingest(A, DEV_A1, { localReceiptId: first.localReceiptId, eventIds: first.eventIds, presentation: presentation("Replay") });
    await ingest(A, DEV_A1, { localReceiptId: first.localReceiptId, presentation: presentation("Retry Changed") });
    const rows = await storedRows(first.receiptId);
    expect(rows).toHaveLength(1);
    expect((rows[0].snapshot.issuer as { brand: string }).brand).toBe("Original");
    expect(await totals(first.receiptId)).toEqual([21870, 5130, 27000]);
  });

  it("concurrent sync of the same receipt stores one presentation", async () => {
    const localReceiptId = `rpc1-concurrent-${Date.now()}`;
    const results = await Promise.allSettled([
      ingest(A, DEV_A1, { localReceiptId, presentation: presentation("Racer One") }),
      ingest(A, DEV_A1, { localReceiptId, presentation: presentation("Racer Two") }),
    ]);
    const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof ingest>>> => r.status === "fulfilled");
    expect(ok.length).toBeGreaterThan(0);
    const receipts = await fixture<{ id: string }[]>`
      SELECT id FROM pos_receipts WHERE org_id = ${ORG_A}::uuid AND local_receipt_id = ${localReceiptId}`;
    expect(receipts).toHaveLength(1);
    // A loser may have been rejected as a duplicate; a later retry attaches nothing new.
    await ingest(A, DEV_A1, { localReceiptId, presentation: presentation("Late Retry") });
    const rows = await storedRows(receipts[0].id);
    expect(rows).toHaveLength(1);
    expect(["Racer One", "Racer Two"]).toContain((rows[0].snapshot.issuer as { brand: string }).brand);
  });

  it("offline sale synced first without a presentation (older outbox event) gets it once from a later retry", async () => {
    const legacy = await ingest(A, DEV_A1, {});
    expect(await storedRows(legacy.receiptId)).toHaveLength(0);
    const [before] = await fixture<{ updated_at: Date }[]>`SELECT updated_at FROM pos_receipts WHERE id = ${legacy.receiptId}::uuid`;
    await ingest(A, DEV_A1, { localReceiptId: legacy.localReceiptId, presentation: presentation("Late Attach") });
    const rows = await storedRows(legacy.receiptId);
    expect(rows).toHaveLength(1);
    const [after] = await fixture<{ updated_at: Date }[]>`SELECT updated_at FROM pos_receipts WHERE id = ${legacy.receiptId}::uuid`;
    expect(after.updated_at.getTime(), "pull re-delivers the receipt").toBeGreaterThanOrEqual(before.updated_at.getTime());
    expect(await totals(legacy.receiptId)).toEqual([21870, 5130, 27000]);
  });

  it("missing or invalid presentation: the sale is kept and every view stays 'not recorded' (no current profile substituted)", async () => {
    const none = await ingest(A, DEV_A1, {});
    const invalid = await ingest(A, DEV_A1, { presentation: presentation("Money", { grossCents: 1 }) });
    for (const sale of [none, invalid]) {
      expect(await storedRows(sale.receiptId)).toHaveLength(0);
      expect(await totals(sale.receiptId)).toEqual([21870, 5130, 27000]);
      const snap = await loadReceiptSnapshotByIdentity(ORG_A, sale.receiptId, DEV_A2);
      expect(snap.ok && "presentation" in snap.snapshot).toBe(false);
      const detail = await fetchPortalReceiptDetail(ORG_A, CUST_A, sale.receiptId);
      expect(detail?.receipt.presentation).toBeNull();
    }
  });

  it("a presentation cannot carry a seller: extra keys are dropped and the seller stays Cloud-verified", async () => {
    const sale = await ingest(A, DEV_A1, { presentation: presentation("No Seller", { soldBy: { displayName: "Mallory" }, cashier: "Mallory" }) });
    const [row] = await storedRows(sale.receiptId);
    expect(JSON.stringify(row.snapshot)).not.toContain("Mallory");
    const events = await fixture`SELECT 1 FROM pos_receipt_events WHERE receipt_id = ${sale.receiptId}::uuid AND actor = 'Mallory'`;
    expect(events).toHaveLength(0);
    const detail = await fetchPortalReceiptDetail(ORG_A, CUST_A, sale.receiptId);
    expect(detail?.receipt.cashier ?? null).not.toBe("Mallory");
  });

  it("cross-organization isolation for presentations and assets", async () => {
    const sale = await ingest(A, DEV_A1, { presentation: presentation("Org A Only") });
    expect((await loadReceiptPresentations(ORG_B, [sale.receiptId])).size).toBe(0);
    const foreign = await loadReceiptSnapshotByIdentity(ORG_B, sale.receiptId, DEV_B1);
    expect(foreign.ok).toBe(false);
    expect(await fetchPortalReceiptDetail(ORG_B, CUST_B, sale.receiptId)).toBeNull();

    const asset = parseReceiptAssetDataUrl(PNG_URL, PNG_SHA);
    if (!asset.ok) throw new Error(asset.reason);
    expect(["stored", "exists"]).toContain(await storeReceiptAssetOnce({ orgId: ORG_A, deviceId: DEV_A1, asset }));
    expect(await storeReceiptAssetOnce({ orgId: ORG_A, deviceId: DEV_A2, asset })).toBe("exists");
    expect(await loadReceiptAsset(ORG_A, PNG_SHA)).toBe(PNG_URL);
    expect(await loadReceiptAsset(ORG_B, PNG_SHA)).toBeNull();

    // The database refuses a presentation row naming another organization's receipt.
    await expect(
      app`INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
          VALUES (${sale.receiptId}::uuid, ${ORG_B}::uuid, ${DEV_B1}::uuid, 1, '{"v":1}'::jsonb, ${"c".repeat(64)})`,
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("the API role cannot update, delete or truncate presentations or assets", async () => {
    const sale = await ingest(A, DEV_A1, { presentation: presentation("Immutable") });
    for (const statement of [
      `UPDATE pos_receipt_presentation_snapshots SET schema_version = 1 WHERE receipt_id = '${sale.receiptId}'`,
      `DELETE FROM pos_receipt_presentation_snapshots WHERE receipt_id = '${sale.receiptId}'`,
      "TRUNCATE pos_receipt_presentation_snapshots",
      "UPDATE org_receipt_assets SET byte_size = byte_size",
      "DELETE FROM org_receipt_assets",
      "TRUNCATE org_receipt_assets",
    ]) {
      await expect(app.unsafe(statement), statement).rejects.toMatchObject({ code: "42501" });
    }
    expect((await storedRows(sale.receiptId))[0].snapshot).toMatchObject({ issuer: { brand: "Immutable" } });
  });
});
