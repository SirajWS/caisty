// TAX.1 transition readiness: read-only, classification of existing organizations.
import { describe, expect, it } from "vitest";

import { classifyOrganizationTransition, loadTax1TransitionReadiness } from "../tax1TransitionReadiness.js";

const FULL = { gates052: true, policy057: true };

function render(query: unknown): string {
  const out: string[] = [];
  const walk = (c: unknown) => {
    if (c && typeof c === "object" && "value" in (c as object)) out.push((c as { value: string[] }).value.join(""));
    else if (c && typeof c === "object" && "queryChunks" in (c as object)) (c as { queryChunks: unknown[] }).queryChunks.forEach(walk);
    else out.push("?");
  };
  ((query as { queryChunks?: unknown[] }).queryChunks ?? []).forEach(walk);
  return out.join("").replace(/\s+/g, " ");
}

const legacyOrg = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Legacy shop",
  created_at: "2026-07-01T10:00:00.000Z",
  currency: "TND",
  legacy_receipts: "186",
  v2_receipts: "0",
  last_legacy_sold_at: "2026-12-08T18:00:00.000Z",
  active_devices: "2",
  unsent_sales: "3",
  app_versions: "1.4.0,unknown",
  revision: null,
};

describe("TAX.1 transition readiness", () => {
  it("existing organization without a gate row is legacy, with its legacy receipt count and warnings", () => {
    const r = classifyOrganizationTransition(legacyOrg, FULL);
    expect(r).toMatchObject({
      financialClass: "legacy",
      gates: { revision: 0, checkoutInclusiveVatReady: false, legacyCheckoutBlocked: false, changeSource: null },
      receipts: { legacy: 186, version2: 0, lastLegacySoldAt: "2026-12-08T18:00:00.000Z" },
      devices: { active: 2, unsentSales: 3, appVersions: ["1.4.0", "unknown"] },
      blockers: [],
    });
    expect(r.warnings).toEqual(["devices_with_unsent_sales", "device_version_unknown", "legacy_receipts_present", "refund_gate_off"]);
  });

  it("missing migrations and missing currency are blockers", () => {
    const r = classifyOrganizationTransition({ ...legacyOrg, currency: null }, { gates052: true, policy057: false });
    expect(r.blockers).toEqual(["migration_057_missing", "business_currency_missing"]);
    expect(classifyOrganizationTransition(legacyOrg, { gates052: false, policy057: false }).blockers).toContain("migration_052_missing");
  });

  it("version 2 and blocked organizations are classified as such", () => {
    expect(classifyOrganizationTransition({ ...legacyOrg, revision: 1, checkout_inclusive_vat_ready: true, cloud_pos_refund_ready: true, change_source: "onboarding" }, FULL)).toMatchObject({ financialClass: "version2", gates: { changeSource: "onboarding" }, blockers: [], warnings: [] });
    expect(classifyOrganizationTransition({ ...legacyOrg, revision: 2, checkout_inclusive_vat_ready: false, legacy_checkout_blocked: true }, FULL).financialClass).toBe("legacy_blocked");
  });

  it("report issues SELECT statements only and totals the classes", async () => {
    const statements: string[] = [];
    const report = await loadTax1TransitionReadiness(async (q) => {
      const text = render(q);
      statements.push(text);
      if (text.includes("attname")) return [{ ok: true, policy: true }];
      return [legacyOrg, { ...legacyOrg, id: "22222222-2222-4222-8222-222222222222", legacy_receipts: "0", revision: 1, checkout_inclusive_vat_ready: true, change_source: "onboarding" }];
    }, new Date("2026-12-09T12:00:00.000Z"));
    expect(report.totals).toEqual({ version2: 1, legacy: 1, legacy_blocked: 0, legacyReceipts: 186 });
    expect(report.generatedAt).toBe("2026-12-09T12:00:00.000Z");
    for (const s of statements) {
      expect(s.trim().toUpperCase().startsWith("SELECT")).toBe(true);
      expect(s).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP|CREATE|GRANT)\b/i);
    }
  });
});
