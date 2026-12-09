import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../db/client.js";
import { orgs } from "../../db/schema/orgs.js";
import {
  __setFinancialGatesExecutorForTests,
  loadOrgFinancialGates,
  posFinancialGatesPayload,
  saveOrgFinancialGates,
} from "../financialGates.js";
import {
  createOrganizationWithFinancialDefaults,
  initializeNewOrganizationFinancialConfiguration,
} from "../organizationOnboarding.js";
import { loadTax1TransitionReadiness } from "../tax1TransitionReadiness.js";

/**
 * TAX.1 VAT policy (Wave 1 F) against PostgreSQL with migration 057:
 * - a new organization is created together with VAT version 2 (and refunds when
 *   every prerequisite exists), audited as 'onboarding', in one transaction;
 * - a failure of the financial configuration creates no organization;
 * - the onboarding default can never be written for an existing organization;
 * - version 1 is never restored (API + database history rule);
 * - a legacy organization can be switched to "new sales blocked" (audited);
 * - the readiness report is read-only.
 *
 * DATABASE_URL         = caisty_app (restricted run) or superuser (privileged run)
 * FIXTURE_DATABASE_URL = bootstrap superuser (fixtures, cleanup)
 * Skipped unless CAISTY_PG_INTEGRATION=1 (isolated, disposable database only).
 */
const LIVE = process.env.CAISTY_PG_INTEGRATION === "1";
const REASON = "TAX.1 W1F isolated policy test";

describe.skipIf(!LIVE)("TAX.1 policy: onboarding default and legacy organization switch (057)", () => {
  let fixture: ReturnType<typeof postgres>;
  const created: string[] = [];
  let admin = "";
  let othersBefore = "";

  const othersFingerprint = async () => {
    const [r] = await fixture<{ h: string }[]>`
      SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM (
        SELECT g::text AS t FROM org_financial_gates g WHERE NOT (g.org_id = ANY(${created}::uuid[]))
        UNION ALL SELECT e::text FROM org_financial_gate_events e WHERE NOT (e.org_id = ANY(${created}::uuid[]))
        UNION ALL SELECT r.id::text || r.gross_cents::text || coalesce(r.financial_calculation_version::text, '-') FROM pos_receipts r
      ) x`;
    return r.h;
  };

  beforeAll(async () => {
    fixture = postgres(process.env.FIXTURE_DATABASE_URL || process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });
    const [policy] = await fixture<{ ok: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.org_financial_gates')
        AND attname = 'legacy_checkout_blocked' AND NOT attisdropped) AS ok`;
    if (!policy?.ok) throw new Error("migration 057 must be applied to the isolated database");
    [{ id: admin }] = await fixture<{ id: string }[]>`SELECT id::text FROM admin_users ORDER BY id LIMIT 1`;
    __setFinancialGatesExecutorForTests(null);
    othersBefore = await othersFingerprint();
  });

  afterAll(async () => {
    if (fixture) {
      if (created.length) await fixture`DELETE FROM orgs WHERE id = ANY(${created}::uuid[])`;
      await fixture.end({ timeout: 5 });
    }
  });

  it("new organization: VAT version 2 (+ refunds when all prerequisites exist), audited as onboarding, same transaction", async () => {
    const { org, financial } = await createOrganizationWithFinancialDefaults({ name: "W1F new org", slug: `w1f-new-${randomUUID().slice(0, 8)}` });
    created.push(org.id);
    expect(financial).toMatchObject({ checkoutInclusiveVatReady: true, created: true });
    // The isolated copy carries 025 / 042 / 054: every refund prerequisite is present.
    expect(financial.missingRefundPrerequisites).toEqual([]);
    expect(financial.cloudPosRefundReady).toBe(true);
    const gates = await loadOrgFinancialGates(org.id);
    expect(gates).toMatchObject({ checkoutInclusiveVatReady: true, cloudPosRefundReady: true, legacyCheckoutBlocked: false, changeSource: "onboarding", revision: 1, source: "server" });
    const events = await fixture<{ revision: number; change_source: string; admin: string | null; change_reason: string }[]>`
      SELECT revision, change_source, updated_by_admin_user_id::text AS admin, change_reason
      FROM org_financial_gate_events WHERE org_id = ${org.id}::uuid ORDER BY revision`;
    expect(events).toEqual([{ revision: 1, change_source: "onboarding", admin: null, change_reason: "new organization default: VAT version 2 on, refunds on" }]);
    expect(posFinancialGatesPayload(gates, { orgId: org.id, deviceId: "d" }).gates).toEqual({ checkoutInclusiveVatReady: true, cloudPosRefundReady: true, legacyCheckoutBlocked: false });
  });

  it("repeat inside the creating transaction is a no-op; outside it the database refuses (existing organization)", async () => {
    const slug = `w1f-idem-${randomUUID().slice(0, 8)}`;
    const orgId = await db.transaction(async (tx) => {
      const [org] = await tx.insert(orgs).values({ name: "W1F idempotent", slug }).returning();
      const exec = (q: ReturnType<typeof sql>) => tx.execute(q);
      const first = await initializeNewOrganizationFinancialConfiguration(exec, org.id);
      const second = await initializeNewOrganizationFinancialConfiguration(exec, org.id);
      expect(first.created).toBe(true);
      expect(second).toMatchObject({ created: false, checkoutInclusiveVatReady: true });
      return org.id;
    });
    created.push(orgId);
    const [{ n }] = await fixture<{ n: number }[]>`SELECT count(*)::int AS n FROM org_financial_gate_events WHERE org_id = ${orgId}::uuid`;
    expect(n).toBe(1);
    await expect(
      db.transaction((tx) => initializeNewOrganizationFinancialConfiguration((q) => tx.execute(q), orgId)),
    ).rejects.toThrow(/financial policy: onboarding defaults only for an organization created in the same transaction/);
  });

  it("existing organization without a row can never get the onboarding default", async () => {
    const legacyId = randomUUID();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${legacyId}::uuid, 'W1F legacy', ${`w1f-legacy-${legacyId.slice(0, 8)}`})`;
    created.push(legacyId);
    await expect(
      db.execute(sql`INSERT INTO org_financial_gates (org_id, checkout_inclusive_vat_ready, revision, change_reason, change_source)
        VALUES (${legacyId}, TRUE, 1, 'new organization default', 'onboarding')`),
    ).rejects.toThrow(/financial policy:/);
    expect(await loadOrgFinancialGates(legacyId)).toMatchObject({ source: "default", checkoutInclusiveVatReady: false, revision: 0 });
  });

  it("fail closed: when the configuration cannot be written, no organization is created", async () => {
    const slug = `w1f-fail-${randomUUID().slice(0, 8)}`;
    await expect(
      createOrganizationWithFinancialDefaults(
        { name: "W1F fail", slug },
        {
          transaction: (fn) =>
            db.transaction((tx) =>
              fn({
                insertOrg: async (v) => (await tx.insert(orgs).values(v).returning())[0],
                execute: async (q) => {
                  const text = JSON.stringify((q as unknown as { queryChunks: unknown[] }).queryChunks);
                  if (text.includes("INSERT INTO org_financial_gates")) throw new Error("simulated storage failure");
                  return tx.execute(q);
                },
              }),
            ),
        },
      ),
    ).rejects.toThrow(/simulated storage failure/);
    const rows = await fixture`SELECT 1 FROM orgs WHERE slug = ${slug}`;
    expect(rows.length).toBe(0);
  });

  it("version 1 is never restored; disabling version 2 blocks new sales instead (audited)", async () => {
    const { org } = await createOrganizationWithFinancialDefaults({ name: "W1F v1 guard", slug: `w1f-v1-${randomUUID().slice(0, 8)}` });
    created.push(org.id);
    const base = { orgId: org.id, adminUserId: admin, reason: REASON };
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false })).toMatchObject({ ok: false, code: "version1_restore_refused" });
    const blocked = await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: true });
    expect(blocked).toMatchObject({ ok: true, gates: { revision: 2, checkoutInclusiveVatReady: false, legacyCheckoutBlocked: true, changeSource: "admin" } });
    // The database remembers that version 2 was on: lifting the block is refused.
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 2, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: false })).toMatchObject({ ok: false, code: "version1_restore_refused" });
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 2, checkoutInclusiveVatReady: true, cloudPosRefundReady: true })).toMatchObject({ ok: true, gates: { revision: 3, checkoutInclusiveVatReady: true } });
    const ev = await fixture<{ revision: number; legacy_checkout_blocked: boolean; previous_legacy_checkout_blocked: boolean; change_source: string }[]>`
      SELECT revision, legacy_checkout_blocked, previous_legacy_checkout_blocked, change_source
      FROM org_financial_gate_events WHERE org_id = ${org.id}::uuid ORDER BY revision`;
    expect(ev.map((e) => [e.revision, e.legacy_checkout_blocked, e.previous_legacy_checkout_blocked, e.change_source])).toEqual([
      [1, false, false, "onboarding"],
      [2, true, false, "admin"],
      [3, true, true, "admin"],
    ]);
  });

  it("legacy organization: the superadmin switch blocks new sales and can be lifted again (never had version 2)", async () => {
    const legacyId = randomUUID();
    await fixture`INSERT INTO orgs (id, name, slug) VALUES (${legacyId}::uuid, 'W1F legacy switch', ${`w1f-ls-${legacyId.slice(0, 8)}`})`;
    created.push(legacyId);
    const base = { orgId: legacyId, adminUserId: admin, reason: REASON };
    const on = await saveOrgFinancialGates({ ...base, expectedRevision: 0, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: true });
    expect(on).toMatchObject({ ok: true, gates: { revision: 1, legacyCheckoutBlocked: true, checkoutInclusiveVatReady: false } });
    const g = await loadOrgFinancialGates(legacyId);
    expect(posFinancialGatesPayload(g, { orgId: legacyId, deviceId: "d" }).gates.legacyCheckoutBlocked).toBe(true);
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: false })).toMatchObject({ ok: true, gates: { revision: 2, legacyCheckoutBlocked: false } });
  });

  it("readiness report is read-only and classifies the test organizations; other organizations unchanged", async () => {
    const report = await db.transaction(
      async (tx) => {
        await tx.execute(sql`SET TRANSACTION READ ONLY`);
        return loadTax1TransitionReadiness((q) => tx.execute(q));
      },
    );
    expect(report.storage).toEqual({ gates052: true, policy057: true });
    const byId = new Map(report.organizations.map((o) => [o.orgId, o]));
    expect(byId.get(created[0])).toMatchObject({ financialClass: "version2", gates: { changeSource: "onboarding" } });
    expect(byId.get(created[2])).toMatchObject({ financialClass: "legacy", gates: { revision: 0 } });
    expect(report.organizations.length).toBeGreaterThanOrEqual(created.length - 0);
    expect(await othersFingerprint()).toBe(othersBefore);
  });
});
