import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  loadReceiptBranding,
  receiptBrandingStorageAvailable,
  saveReceiptBranding,
  setReceiptBrandingStorageAvailableForTests,
} from "../receiptBranding.js";
import {
  parseReceiptAssetDataUrl,
  setReceiptPresentationStorageAvailableForTests,
  storeReceiptAssetOnce,
} from "../receiptPresentation.js";
import { sha256Hex } from "../receiptPresentationSchema.js";

/**
 * RECEIPT.BRANDING.CLOUD.1 — the real branding service against a database
 * that has migrations 049 + 050. DISPOSABLE DATABASES ONLY: runs only with
 * CAISTY_PG_050_DISPOSABLE=1 and refuses the staging database host.
 *
 * DATABASE_URL         = caisty_app (as the API connects)
 * FIXTURE_DATABASE_URL = privileged role for fixtures
 */
const LIVE = process.env.CAISTY_PG_050_DISPOSABLE === "1";

const ORG_A = "0b1a0001-aaaa-4aa1-8a01-0000000b1a01";
const ORG_B = "0b1a0002-bbbb-4bb1-8b01-0000000b1b01";
const CUST_A = "0b1a0003-aaaa-4aa1-8a01-0000000b1a01";
const CUST_B = "0b1a0004-bbbb-4bb1-8b01-0000000b1b01";

const PNG_1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PNG_2 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const PNG_B =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SHA_1 = sha256Hex(PNG_1);
const SHA_2 = sha256Hex(PNG_2);
const SHA_B = sha256Hex(PNG_B);

describe.skipIf(!LIVE)("RECEIPT.BRANDING.CLOUD.1 against a disposable 050 database", () => {
  let fixture: ReturnType<typeof postgres>;
  let app: ReturnType<typeof postgres>;
  let fixtureReady = false;
  let financialBefore = "";

  async function financialFingerprint() {
    const [row] = await fixture<{ h: string }[]>`
      SELECT md5(
        (SELECT coalesce(string_agg(x::text, ',' ORDER BY x::text), '') FROM pos_receipts x) ||
        (SELECT coalesce(string_agg(y::text, ',' ORDER BY y::text), '') FROM pos_receipt_presentation_snapshots y) ||
        (SELECT coalesce(string_agg(z::text, ',' ORDER BY z::text), '') FROM pos_sale_payments z)
      ) AS h`;
    return row.h;
  }

  async function cleanup() {
    // Cascade of an entire organization removal is the only allowed delete path.
    await fixture`DELETE FROM customers WHERE id IN (${CUST_A}::uuid, ${CUST_B}::uuid)`;
    await fixture`DELETE FROM orgs WHERE id IN (${ORG_A}::uuid, ${ORG_B}::uuid)`;
  }

  async function asset(orgId: string, dataUrl: string) {
    const parsed = parseReceiptAssetDataUrl(dataUrl, sha256Hex(dataUrl));
    if (!parsed.ok) throw new Error(parsed.reason);
    return storeReceiptAssetOnce({ orgId, deviceId: null, asset: parsed });
  }

  const value = (over: Record<string, unknown> = {}) => ({
    logoSha256: SHA_1 as string | null,
    footerImageSha256: SHA_2 as string | null,
    footerNote: "Merci — شكرا" as string | null,
    footerPromoText: "Visit us" as string | null,
    ...over,
  });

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
    setReceiptBrandingStorageAvailableForTests(null);
    expect(await receiptBrandingStorageAvailable(), "049 + 050 tables present").toBe(true);
    await cleanup();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${ORG_A}::uuid, 'BR1 A', 'br1-a'), (${ORG_B}::uuid, 'BR1 B', 'br1-b')`;
    await fixture`INSERT INTO customers (id, org_id, name, email, status, password_hash, portal_status, email_verified_at, profile)
      VALUES (${CUST_A}::uuid, ${ORG_A}::uuid, 'BR1 A', 'br1.a@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb),
             (${CUST_B}::uuid, ${ORG_B}::uuid, 'BR1 B', 'br1.b@caisty.local', 'active', 'x', 'active', NOW(), '{}'::jsonb)`;
    financialBefore = await financialFingerprint();
    expect(await asset(ORG_A, PNG_1)).toBe("stored");
    expect(await asset(ORG_A, PNG_2)).toBe("stored");
    expect(await asset(ORG_B, PNG_B)).toBe("stored");
  });

  afterAll(async () => {
    try {
      if (fixtureReady) await cleanup();
    } finally {
      await fixture?.end();
      await app?.end();
    }
  });

  it("not configured: no row, version 0 (no device branding is chosen as default)", async () => {
    expect(await loadReceiptBranding(ORG_A)).toEqual({ configured: false, version: 0 });
    expect(await loadReceiptBranding(ORG_B)).toEqual({ configured: false, version: 0 });
  });

  it("first save creates version 1; history written by the database", async () => {
    const out = await saveReceiptBranding({ orgId: ORG_A, customerId: CUST_A, expectedVersion: 0, value: value() });
    expect(out).toMatchObject({ ok: true, branding: { configured: true, version: 1, logoSha256: SHA_1, footerImageSha256: SHA_2 } });
    const history = await fixture<{ version: number }[]>`SELECT version FROM org_receipt_branding_history WHERE org_id = ${ORG_A}::uuid`;
    expect(history.map((h) => h.version)).toEqual([1]);
    // A second "first save" is a conflict, never an overwrite.
    const again = await saveReceiptBranding({ orgId: ORG_A, customerId: CUST_A, expectedVersion: 0, value: value({ footerNote: "x" }) });
    expect(again).toMatchObject({ ok: false, code: "version_conflict", current: { version: 1, footerNote: "Merci — شكرا" } });
  });

  it("concurrent saves of the same version: exactly one wins, the other gets the current version", async () => {
    const results = await Promise.all([
      saveReceiptBranding({ orgId: ORG_A, customerId: CUST_A, expectedVersion: 1, value: value({ footerNote: "Editor 1" }) }),
      saveReceiptBranding({ orgId: ORG_A, customerId: CUST_A, expectedVersion: 1, value: value({ footerNote: "Editor 2" }) }),
    ]);
    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toEqual([expect.objectContaining({ code: "version_conflict", current: expect.objectContaining({ version: 2 }) })]);
    const current = await loadReceiptBranding(ORG_A);
    expect(current).toMatchObject({ version: 2, footerNote: (winners[0] as { branding: { footerNote: string } }).branding.footerNote });
  });

  it("explicit image removal is a new version with no reference; earlier versions stay in history", async () => {
    const out = await saveReceiptBranding({
      orgId: ORG_A,
      customerId: CUST_A,
      expectedVersion: 2,
      value: value({ logoSha256: null, footerImageSha256: null, footerPromoText: null }),
    });
    expect(out).toMatchObject({ ok: true, branding: { version: 3, logoSha256: null, footerImageSha256: null, footerPromoText: null } });
    const history = await fixture<{ version: number; logo_sha256: string | null }[]>`
      SELECT version, logo_sha256 FROM org_receipt_branding_history WHERE org_id = ${ORG_A}::uuid ORDER BY version`;
    expect(history.map((h) => [h.version, h.logo_sha256])).toEqual([[1, SHA_1], [2, SHA_1], [3, null]]);
    // The removed image itself stays stored (old receipts still reference it).
    const [held] = await fixture<{ n: number }[]>`SELECT count(*)::int AS n FROM org_receipt_assets WHERE org_id = ${ORG_A}::uuid AND sha256 = ${SHA_1}`;
    expect(held.n).toBe(1);
  });

  it("tenant isolation: another organization's image cannot be referenced; branding is per organization", async () => {
    const out = await saveReceiptBranding({ orgId: ORG_A, customerId: CUST_A, expectedVersion: 3, value: value({ logoSha256: SHA_B }) });
    expect(out).toEqual({ ok: false, code: "asset_not_found", missing: [SHA_B] });
    expect(await loadReceiptBranding(ORG_B)).toEqual({ configured: false, version: 0 });
    // Directly, as the API role: the composite foreign key refuses it too.
    await expect(app`
      INSERT INTO org_receipt_branding (org_id, version, logo_sha256) VALUES (${ORG_B}::uuid, 1, ${SHA_1})`).rejects.toThrow(/foreign key/);
  });

  it("the API role cannot delete, skip versions or write history", async () => {
    await expect(app`DELETE FROM org_receipt_branding WHERE org_id = ${ORG_A}::uuid`).rejects.toThrow(/permission denied/);
    await expect(app`UPDATE org_receipt_branding SET version = version + 5 WHERE org_id = ${ORG_A}::uuid`).rejects.toThrow(/increase by one/);
    await expect(app`
      INSERT INTO org_receipt_branding_history (org_id, version, updated_at) VALUES (${ORG_A}::uuid, 99, NOW())`).rejects.toThrow(/permission denied/);
    await expect(app`UPDATE org_receipt_branding SET org_id = ${ORG_B}::uuid, version = version + 1 WHERE org_id = ${ORG_A}::uuid`).rejects.toThrow(
      /cannot change|foreign key|duplicate/,
    );
  });

  it("receipts, their frozen presentations and payments are untouched by branding changes", async () => {
    expect(await financialFingerprint()).toBe(financialBefore);
  });
});
