// FINANCIAL.GATES.1 — organization-scoped gates: default disabled, fail closed,
// strict organization binding, validated and revisioned superadmin changes.
import { afterEach, describe, expect, it } from "vitest";

import {
  FINANCIAL_GATE_MAX_AGE_SECONDS,
  __setFinancialGatesExecutorForTests,
  loadOrgFinancialGates,
  posFinancialGatesPayload,
  refundEventAlreadyRecorded,
  saveOrgFinancialGates,
  validateFinancialGatesChange,
} from "../financialGates.js";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";

type Row = { org_id: string; checkout_inclusive_vat_ready: boolean; cloud_pos_refund_ready: boolean; revision: number; updated_at: string };

/** Minimal in-memory stand-in: recognises the statements the module issues. */
function fakeDb(opts: { storage?: boolean; rows?: Row[]; throwOnRead?: boolean; events?: string[] } = {}) {
  const rows = opts.rows ?? [];
  const calls: string[] = [];
  __setFinancialGatesExecutorForTests(async (query) => {
    const q = query as unknown as { queryChunks: unknown[] };
    const chunks = q.queryChunks ?? [];
    const text = chunks.map((c) => (typeof c === "object" && c && "value" in (c as object) ? String((c as { value: unknown[] }).value.join("")) : "?")).join("");
    const params = chunks.filter((c) => !(typeof c === "object" && c && "value" in (c as object)));
    calls.push(text.replace(/\s+/g, " ").trim());
    if (text.includes("to_regclass")) return [{ ok: opts.storage !== false }];
    if (text.includes("FROM org_financial_gates WHERE")) {
      if (opts.throwOnRead) throw new Error("boom");
      return rows.filter((r) => r.org_id === params[0]);
    }
    if (text.includes("FROM orgs")) return [ORG_A, ORG_B].includes(String(params[0])) ? [{ id: params[0] }] : [];
    if (text.includes("INSERT INTO org_financial_gates")) {
      if (rows.some((r) => r.org_id === params[0])) return [];
      rows.push({ org_id: String(params[0]), checkout_inclusive_vat_ready: Boolean(params[1]), cloud_pos_refund_ready: Boolean(params[2]), revision: 1, updated_at: "2026-12-08T10:00:00.000Z" });
      return [{ org_id: params[0] }];
    }
    if (text.includes("UPDATE org_financial_gates")) {
      const [checkout, refund, , , orgId, expected] = params as [boolean, boolean, string, string, string, number];
      const row = rows.find((r) => r.org_id === orgId && r.revision === expected);
      if (!row) return [];
      Object.assign(row, { checkout_inclusive_vat_ready: checkout, cloud_pos_refund_ready: refund, revision: row.revision + 1 });
      return [{ org_id: orgId }];
    }
    if (text.includes("FROM pos_receipt_events")) return (opts.events ?? []).includes(`${params[0]}:${params[1]}`) ? [{ hit: 1 }] : [];
    return [];
  });
  return { rows, calls };
}

afterEach(() => __setFinancialGatesExecutorForTests(null));

describe("FINANCIAL.GATES.1 Cloud gates", () => {
  it("default disabled when the organization has no row", async () => {
    fakeDb();
    expect(await loadOrgFinancialGates(ORG_A)).toMatchObject({ checkoutInclusiveVatReady: false, cloudPosRefundReady: false, revision: 0, source: "default" });
  });

  it("fails closed when migration 052 is not applied or the read fails", async () => {
    fakeDb({ storage: false });
    expect(await loadOrgFinancialGates(ORG_A)).toMatchObject({ checkoutInclusiveVatReady: false, cloudPosRefundReady: false, source: "unavailable" });
    fakeDb({ throwOnRead: true, rows: [] });
    expect((await loadOrgFinancialGates(ORG_A)).source).toBe("unavailable");
    fakeDb({ storage: false });
    expect(await saveOrgFinancialGates({ orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 0, checkoutInclusiveVatReady: true, cloudPosRefundReady: false, reason: "TND acceptance org" })).toEqual({ ok: false, code: "unavailable" });
  });

  it("strict organization isolation: enabling org A never enables org B", async () => {
    fakeDb({ rows: [{ org_id: ORG_A, checkout_inclusive_vat_ready: true, cloud_pos_refund_ready: true, revision: 3, updated_at: "2026-12-08T10:00:00.000Z" }] });
    expect((await loadOrgFinancialGates(ORG_A)).checkoutInclusiveVatReady).toBe(true);
    expect(await loadOrgFinancialGates(ORG_B)).toMatchObject({ checkoutInclusiveVatReady: false, cloudPosRefundReady: false, source: "default" });
    // A device of org B never receives org A's values.
    const a = await loadOrgFinancialGates(ORG_A);
    expect(posFinancialGatesPayload(a, { orgId: ORG_B, deviceId: "d" }).gates).toEqual({ checkoutInclusiveVatReady: false, cloudPosRefundReady: false, legacyCheckoutBlocked: false });
  });

  it("POS payload carries revision, issue time and max age", async () => {
    fakeDb({ rows: [{ org_id: ORG_A, checkout_inclusive_vat_ready: true, cloud_pos_refund_ready: false, revision: 2, updated_at: "2026-12-08T10:00:00.000Z" }] });
    const p = posFinancialGatesPayload(await loadOrgFinancialGates(ORG_A), { orgId: ORG_A, deviceId: "d1" }, new Date("2026-12-08T12:00:00.000Z"));
    expect(p).toMatchObject({ ok: true, orgId: ORG_A, deviceId: "d1", revision: 2, source: "server", issuedAt: "2026-12-08T12:00:00.000Z", maxAgeSeconds: FINANCIAL_GATE_MAX_AGE_SECONDS });
    expect(p.gates).toEqual({ checkoutInclusiveVatReady: true, cloudPosRefundReady: false, legacyCheckoutBlocked: false });
  });

  it("changes need explicit booleans, a reason and a valid revision", () => {
    const base = { orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 0, checkoutInclusiveVatReady: true, cloudPosRefundReady: false, reason: "TND acceptance org" };
    expect(validateFinancialGatesChange(base).ok).toBe(true);
    expect(validateFinancialGatesChange({ ...base, reason: "short" }).ok).toBe(false);
    expect(validateFinancialGatesChange({ ...base, checkoutInclusiveVatReady: "true" }).ok).toBe(false);
    expect(validateFinancialGatesChange({ ...base, cloudPosRefundReady: undefined }).ok).toBe(false);
    expect(validateFinancialGatesChange({ ...base, expectedRevision: -1 }).ok).toBe(false);
    expect(validateFinancialGatesChange({ ...base, adminUserId: "" }).ok).toBe(false);
    expect(validateFinancialGatesChange({ ...base, orgId: "not-a-uuid" }).ok).toBe(false);
  });

  it("revisioned save: insert at 1, update +1, stale revision → conflict, unknown org → 404", async () => {
    fakeDb();
    const first = await saveOrgFinancialGates({ orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 0, checkoutInclusiveVatReady: true, cloudPosRefundReady: false, reason: "TND acceptance org" });
    expect(first).toMatchObject({ ok: true, gates: { revision: 1, checkoutInclusiveVatReady: true } });
    const stale = await saveOrgFinancialGates({ orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 0, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, reason: "second admin, stale view" });
    expect(stale).toMatchObject({ ok: false, code: "revision_conflict", current: { revision: 1 } });
    // TAX.1 policy: version 1 is never restored (without 057 the block cannot be set either).
    const off = await saveOrgFinancialGates({ orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 1, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, reason: "disable after acceptance" });
    expect(off).toMatchObject({ ok: false, code: "version1_restore_refused" });
    const refundOn = await saveOrgFinancialGates({ orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 1, checkoutInclusiveVatReady: true, cloudPosRefundReady: true, reason: "enable refunds after acceptance" });
    expect(refundOn).toMatchObject({ ok: true, gates: { revision: 2, checkoutInclusiveVatReady: true, cloudPosRefundReady: true } });
    expect(await saveOrgFinancialGates({ orgId: "44444444-4444-4444-8444-444444444444", adminUserId: ADMIN, expectedRevision: 0, checkoutInclusiveVatReady: true, cloudPosRefundReady: true, reason: "unknown organization" })).toEqual({ ok: false, code: "org_not_found" });
  });

  it("legacyCheckoutBlocked is optional but must be boolean; needs 057 to be set", async () => {
    const base = { orgId: ORG_A, adminUserId: ADMIN, expectedRevision: 0, checkoutInclusiveVatReady: false, cloudPosRefundReady: false, reason: "legacy organization switch" };
    expect(validateFinancialGatesChange(base)).toMatchObject({ ok: true, legacyCheckoutBlocked: null });
    expect(validateFinancialGatesChange({ ...base, legacyCheckoutBlocked: "yes" }).ok).toBe(false);
    fakeDb();
    expect(await saveOrgFinancialGates({ ...base, legacyCheckoutBlocked: true })).toMatchObject({ ok: false, code: "policy_unavailable" });
  });

  it("refund replay check is organization-bound", async () => {
    const ev = "55555555-5555-4555-8555-555555555555";
    fakeDb({ events: [`${ORG_A}:${ev}`] });
    expect(await refundEventAlreadyRecorded(ORG_A, ev)).toBe(true);
    expect(await refundEventAlreadyRecorded(ORG_B, ev)).toBe(false);
    expect(await refundEventAlreadyRecorded(ORG_A, "")).toBe(false);
  });
});
