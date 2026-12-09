// TAX.1 VAT policy (057) on the Cloud gates: legacy checkout block, version 1
// never restored, onboarding source visible, payload carries the block.
import { afterEach, describe, expect, it } from "vitest";

import {
  __setFinancialGatesExecutorForTests,
  listOrgFinancialGateEvents,
  loadOrgFinancialGates,
  posFinancialGatesPayload,
  saveOrgFinancialGates,
} from "../financialGates.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN = "33333333-3333-4333-8333-333333333333";

type Row = {
  org_id: string;
  checkout_inclusive_vat_ready: boolean;
  cloud_pos_refund_ready: boolean;
  legacy_checkout_blocked: boolean;
  change_source: string;
  revision: number;
  updated_at: string;
};

function render(query: unknown) {
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
  const isText = (c: unknown) => typeof c === "object" && c !== null && "value" in (c as object);
  return {
    text: chunks.map((c) => (isText(c) ? (c as { value: string[] }).value.join("") : "?")).join("").replace(/\s+/g, " "),
    params: chunks.filter((c) => !isText(c)),
  };
}

function fakePolicyDb(rows: Row[] = [], opts: { dbRejects?: boolean } = {}) {
  const statements: string[] = [];
  __setFinancialGatesExecutorForTests(async (query) => {
    const { text, params } = render(query);
    statements.push(text);
    if (text.includes("to_regclass")) return [{ ok: true, policy: true }];
    if (text.includes("FROM org_financial_gate_events")) return [{ revision: 1, checkout_inclusive_vat_ready: true, cloud_pos_refund_ready: true, previous_checkout_inclusive_vat_ready: false, previous_cloud_pos_refund_ready: false, legacy_checkout_blocked: false, previous_legacy_checkout_blocked: false, change_source: "onboarding", change_reason: "new organization default: VAT version 2 on, refunds on", updated_by_admin_user_id: null, updated_at: "2026-12-09T10:00:00.000Z" }];
    if (text.includes("FROM org_financial_gates WHERE")) return rows.filter((r) => r.org_id === params[0]);
    if (text.includes("FROM orgs")) return params[0] === ORG ? [{ id: ORG }] : [];
    if (text.includes("INSERT INTO org_financial_gates")) {
      const [orgId, checkout, refund, , , blocked] = params as [string, boolean, boolean, string, string, boolean];
      if (rows.some((r) => r.org_id === orgId)) return [];
      rows.push({ org_id: orgId, checkout_inclusive_vat_ready: checkout, cloud_pos_refund_ready: refund, legacy_checkout_blocked: blocked, change_source: "admin", revision: 1, updated_at: "2026-12-09T10:00:00.000Z" });
      return [{ org_id: orgId }];
    }
    if (text.includes("UPDATE org_financial_gates")) {
      if (opts.dbRejects) throw new Error("financial policy: version 1 checkout cannot be restored");
      const [checkout, refund, , , blocked, orgId, expected] = params as [boolean, boolean, string, string, boolean, string, number];
      const row = rows.find((r) => r.org_id === orgId && r.revision === expected);
      if (!row) return [];
      Object.assign(row, { checkout_inclusive_vat_ready: checkout, cloud_pos_refund_ready: refund, legacy_checkout_blocked: blocked, change_source: "admin", revision: row.revision + 1 });
      return [{ org_id: orgId }];
    }
    return [];
  });
  return { rows, statements };
}

const onboardingRow = (): Row => ({ org_id: ORG, checkout_inclusive_vat_ready: true, cloud_pos_refund_ready: true, legacy_checkout_blocked: false, change_source: "onboarding", revision: 1, updated_at: "2026-12-09T10:00:00.000Z" });
const base = { orgId: ORG, adminUserId: ADMIN, reason: "TAX.1 transition of this organization" };

afterEach(() => __setFinancialGatesExecutorForTests(null));

describe("TAX.1 policy: Cloud gates with migration 057", () => {
  it("reads the onboarding source and the legacy block; payload carries the block for the own organization only", async () => {
    fakePolicyDb([{ ...onboardingRow(), checkout_inclusive_vat_ready: false, legacy_checkout_blocked: true, change_source: "admin" }]);
    const g = await loadOrgFinancialGates(ORG);
    expect(g).toMatchObject({ legacyCheckoutBlocked: true, changeSource: "admin", checkoutInclusiveVatReady: false, source: "server" });
    expect(posFinancialGatesPayload(g, { orgId: ORG, deviceId: "d" }).gates.legacyCheckoutBlocked).toBe(true);
    expect(posFinancialGatesPayload(g, { orgId: "44444444-4444-4444-8444-444444444444", deviceId: "d" }).gates.legacyCheckoutBlocked).toBe(false);
    fakePolicyDb([onboardingRow()]);
    expect(await loadOrgFinancialGates(ORG)).toMatchObject({ changeSource: "onboarding", checkoutInclusiveVatReady: true, legacyCheckoutBlocked: false });
    expect((await listOrgFinancialGateEvents(ORG))[0]).toMatchObject({ changeSource: "onboarding", updatedByAdminUserId: "", legacyCheckoutBlocked: false });
  });

  it("existing legacy organization without row: superadmin switch blocks new sales (insert, audited by the DB)", async () => {
    const { rows } = fakePolicyDb();
    const r = await saveOrgFinancialGates({ ...base, expectedRevision: 0, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: true });
    expect(r).toMatchObject({ ok: true, gates: { revision: 1, checkoutInclusiveVatReady: false, legacyCheckoutBlocked: true } });
    expect(rows[0]).toMatchObject({ legacy_checkout_blocked: true, change_source: "admin" });
  });

  it("omitted legacyCheckoutBlocked keeps the current value", async () => {
    const { rows } = fakePolicyDb([{ ...onboardingRow(), checkout_inclusive_vat_ready: false, legacy_checkout_blocked: true, change_source: "admin" }]);
    const r = await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: true, cloudPosRefundReady: false });
    expect(r.ok).toBe(true);
    expect(rows[0]).toMatchObject({ checkout_inclusive_vat_ready: true, legacy_checkout_blocked: true, revision: 2 });
  });

  it("version 1 is never restored: disabling version 2 needs the block", async () => {
    fakePolicyDb([onboardingRow()]);
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false })).toMatchObject({ ok: false, code: "version1_restore_refused" });
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: false })).toMatchObject({ ok: false, code: "version1_restore_refused" });
    const blocked = await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: true });
    expect(blocked).toMatchObject({ ok: true, gates: { revision: 2, checkoutInclusiveVatReady: false, legacyCheckoutBlocked: true, changeSource: "admin" } });
  });

  it("database refusal (history rule) is reported as version1_restore_refused, not as unavailable", async () => {
    fakePolicyDb([{ ...onboardingRow(), checkout_inclusive_vat_ready: false, legacy_checkout_blocked: true, change_source: "admin" }], { dbRejects: true });
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: false })).toMatchObject({ ok: false, code: "version1_restore_refused" });
  });

  it("stale expectedRevision → conflict before any write", async () => {
    const { statements } = fakePolicyDb([onboardingRow()]);
    expect(await saveOrgFinancialGates({ ...base, expectedRevision: 0, checkoutInclusiveVatReady: true, cloudPosRefundReady: true })).toMatchObject({ ok: false, code: "revision_conflict", current: { revision: 1 } });
    expect(statements.some((s) => s.includes("INSERT") || s.includes("UPDATE"))).toBe(false);
  });
});
