// TAX.1 VAT policy: new organizations get VAT version 2 in the same transaction
// as the organization; refunds only with every prerequisite; fail closed.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  FinancialOnboardingError,
  REFUND_PREREQUISITES,
  createOrganizationWithFinancialDefaults,
  initializeNewOrganizationFinancialConfiguration,
  isFinancialOnboardingError,
  newOrganizationDefaultReason,
  type OrganizationCreationDeps,
} from "../organizationOnboarding.js";

const ORG = "0a0a0a0a-0000-4000-8000-000000000001";

function render(query: unknown) {
  const chunks = (query as { queryChunks?: unknown[] }).queryChunks ?? [];
  const isText = (c: unknown) => typeof c === "object" && c !== null && "value" in (c as object);
  const flat: string[] = [];
  const params: unknown[] = [];
  const walk = (c: unknown) => {
    if (isText(c)) flat.push((c as { value: string[] }).value.join(""));
    else if (c && typeof c === "object" && "queryChunks" in (c as object)) (c as { queryChunks: unknown[] }).queryChunks.forEach(walk);
    else {
      flat.push("?");
      params.push(c);
    }
  };
  chunks.forEach(walk);
  return { text: flat.join("").replace(/\s+/g, " "), params };
}

type FakeOpts = { storage?: { ok: boolean; policy: boolean }; prerequisites?: Partial<Record<string, boolean>>; storedCheckout?: boolean };

function fakeExecute(opts: FakeOpts = {}) {
  const gates = new Map<string, { checkout: boolean; refund: boolean; reason: string; source: string }>();
  const events: string[] = [];
  const statements: string[] = [];
  const execute = async (query: unknown) => {
    const { text, params } = render(query);
    statements.push(text);
    if (text.includes("attname = 'legacy_checkout_blocked'")) return [opts.storage ?? { ok: true, policy: true }];
    if (text.includes("refund_events_storage")) {
      const all = Object.fromEntries(REFUND_PREREQUISITES.map((p) => [p, true]));
      return [{ ...all, ...(opts.prerequisites ?? {}) }];
    }
    if (text.includes("INSERT INTO org_financial_gates")) {
      const [orgId, refund, reason] = params as [string, boolean, string];
      if (gates.has(orgId)) return [];
      gates.set(orgId, { checkout: opts.storedCheckout ?? true, refund, reason, source: "onboarding" });
      events.push(orgId);
      return [{ org_id: orgId }];
    }
    if (text.includes("FROM org_financial_gates WHERE")) {
      const g = gates.get(String(params[0]));
      return g ? [{ checkout_inclusive_vat_ready: g.checkout, cloud_pos_refund_ready: g.refund }] : [];
    }
    return [];
  };
  return { execute, gates, events, statements };
}

describe("TAX.1 onboarding: financial configuration of a new organization", () => {
  it("VAT version 2 on and refunds on when every refund prerequisite is present", async () => {
    const f = fakeExecute();
    const r = await initializeNewOrganizationFinancialConfiguration(f.execute, ORG);
    expect(r).toEqual({ orgId: ORG, checkoutInclusiveVatReady: true, cloudPosRefundReady: true, missingRefundPrerequisites: [], created: true });
    expect(f.gates.get(ORG)).toMatchObject({ checkout: true, refund: true, reason: "new organization default: VAT version 2 on, refunds on" });
    expect(f.statements.find((s) => s.includes("INSERT"))).toMatch(/'onboarding'/);
  });

  it("refunds stay off (and the reason names what is missing) when a prerequisite is missing", async () => {
    const f = fakeExecute({ prerequisites: { receipt_immutability: false, refund_idempotency_index: false } });
    const r = await initializeNewOrganizationFinancialConfiguration(f.execute, ORG);
    expect(r).toMatchObject({ checkoutInclusiveVatReady: true, cloudPosRefundReady: false, missingRefundPrerequisites: ["refund_idempotency_index", "receipt_immutability"] });
    expect(f.gates.get(ORG)?.reason).toBe("new organization default: VAT version 2 on, refunds off (missing: refund_idempotency_index, receipt_immutability)");
    expect(f.gates.get(ORG)!.reason.length).toBeLessThanOrEqual(500);
  });

  it("idempotent: a second call writes nothing and returns the stored state", async () => {
    const f = fakeExecute();
    await initializeNewOrganizationFinancialConfiguration(f.execute, ORG);
    const again = await initializeNewOrganizationFinancialConfiguration(f.execute, ORG);
    expect(again).toMatchObject({ created: false, checkoutInclusiveVatReady: true, cloudPosRefundReady: true });
    expect(f.events).toEqual([ORG]);
  });

  it("fails closed when 052 or 057 is missing (nothing inserted)", async () => {
    for (const storage of [{ ok: false, policy: false }, { ok: true, policy: false }]) {
      const f = fakeExecute({ storage });
      await expect(initializeNewOrganizationFinancialConfiguration(f.execute, ORG)).rejects.toBeInstanceOf(FinancialOnboardingError);
      expect(f.gates.size).toBe(0);
    }
  });

  it("fails closed when the stored configuration is not version 2", async () => {
    const f = fakeExecute({ storedCheckout: false });
    await expect(initializeNewOrganizationFinancialConfiguration(f.execute, ORG)).rejects.toSatisfy(isFinancialOnboardingError);
  });

  it("organization and configuration share one transaction: a failure creates no organization", async () => {
    const committed: string[] = [];
    const deps = (opts: FakeOpts): OrganizationCreationDeps => ({
      transaction: async (fn) => {
        const pending: string[] = [];
        const f = fakeExecute(opts);
        const result = await fn({
          insertOrg: async (v) => {
            pending.push(v.slug);
            return { id: ORG, name: v.name, slug: v.slug, createdAt: new Date(), updatedAt: new Date() };
          },
          execute: f.execute,
        });
        committed.push(...pending); // commit only if fn resolved
        return result;
      },
    });
    await expect(createOrganizationWithFinancialDefaults({ name: "A", slug: "a-1" }, deps({ storage: { ok: true, policy: false } }))).rejects.toBeInstanceOf(FinancialOnboardingError);
    expect(committed).toEqual([]);
    const ok = await createOrganizationWithFinancialDefaults({ name: "B", slug: "b-1" }, deps({}));
    expect(ok.financial).toMatchObject({ checkoutInclusiveVatReady: true, cloudPosRefundReady: true });
    expect(committed).toEqual(["b-1"]);
  });

  it("every registered organization-creation route uses the authoritative function (no direct org insert)", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
    const read = (rel: string) => readFileSync(join(root, rel), "utf8");
    for (const rel of ["src/routes/portalAuthRoutes.ts", "src/routes/portal-google-auth.ts", "src/routes/customers.ts"]) {
      const src = read(rel);
      expect(src, rel).toMatch(/createOrganizationWithFinancialDefaults\(/);
      expect(src, rel).not.toMatch(/\.insert\(orgs\)/);
    }
    // The legacy duplicate src/routes/portal-auth.ts was dead code and has been deleted.
    expect(existsSync(join(root, "src/routes/portal-auth.ts"))).toBe(false);
    expect(read("src/server.ts")).not.toMatch(/routes\/portal-auth\.js/);
  });

  it("no source file other than the onboarding module and the guarded seed inserts into orgs", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "src");
    const allowed = new Set(["lib/organizationOnboarding.ts", "db/seed.ts"]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
          if (name !== "__tests__" && name !== "node_modules") walk(full);
        } else if (/\.(ts|tsx|js|mjs)$/.test(name)) {
          const rel = full.slice(root.length + 1).split("\\").join("/");
          const src = readFileSync(full, "utf8");
          if (/\.insert\(\s*(?:schema\.)?orgs\s*\)|insert\s+into\s+"?orgs"?/i.test(src) && !allowed.has(rel)) {
            offenders.push(rel);
          }
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });

  it("reason text stays within the audited 10..500 characters", () => {
    expect(newOrganizationDefaultReason([]).length).toBeGreaterThanOrEqual(10);
    expect(newOrganizationDefaultReason([...REFUND_PREREQUISITES]).length).toBeLessThanOrEqual(500);
  });
});
