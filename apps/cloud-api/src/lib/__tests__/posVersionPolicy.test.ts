// TAX.1 R2 — minimum supported POS version: decision matrix, global/org
// switches (default off), admin change, onboarding default, migration 059.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  FinancialOnboardingError,
  createOrganizationWithFinancialDefaults,
  initializeNewOrganizationPosVersionPolicy,
  type OrganizationCreationDeps,
} from "../organizationOnboarding.js";
import {
  __setPosVersionPolicyDepsForTests,
  checkPosVersionForOrg,
  evaluatePosVersionPolicy,
  loadOrgPosVersionPolicy,
  readClientPosVersion,
  readGlobalMinimumPosVersion,
  saveOrgPosVersionPolicy,
} from "../posVersionPolicy.js";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADMIN = "33333333-3333-4333-8333-333333333333";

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

type Row = { org_id: string; min_version_enforced: boolean; change_source: string; revision: number; updated_at: string };

function fakeDb(rows: Row[] = [], opts: { storage?: boolean; probeThrows?: boolean; readThrows?: boolean } = {}) {
  const statements: string[] = [];
  const exec = async (query: unknown) => {
    const { text, params } = render(query);
    statements.push(text);
    if (text.includes("to_regclass('public.org_pos_version_policy')")) {
      if (opts.probeThrows) throw new Error("db down");
      return [{ ok: opts.storage ?? true }];
    }
    if (text.includes("FROM org_pos_version_policy WHERE")) {
      if (opts.readThrows) throw new Error("db down");
      return rows.filter((r) => r.org_id === params[0]);
    }
    if (text.includes("FROM orgs")) return params[0] === ORG ? [{ id: ORG }] : [];
    if (text.includes("INSERT INTO org_pos_version_policy")) {
      const [orgId, enforced] = params as [string, boolean];
      if (rows.some((r) => r.org_id === orgId)) return [];
      rows.push({ org_id: orgId, min_version_enforced: enforced, change_source: "admin", revision: 1, updated_at: "2026-12-09T10:00:00.000Z" });
      return [{ org_id: orgId }];
    }
    if (text.includes("UPDATE org_pos_version_policy")) {
      const [enforced, , , orgId, expected] = params as [boolean, string, string, string, number];
      const row = rows.find((r) => r.org_id === orgId && r.revision === expected);
      if (!row) return [];
      Object.assign(row, { min_version_enforced: enforced, change_source: "admin", revision: row.revision + 1 });
      return [{ org_id: orgId }];
    }
    return [];
  };
  __setPosVersionPolicyDepsForTests({ exec: exec as never });
  return { rows, statements };
}

afterEach(() => __setPosVersionPolicyDepsForTests({ exec: null, env: null }));

describe("TAX.1 R2 decision matrix", () => {
  const d = (globalMinimum: string | null, orgEnforced: boolean, clientVersion: string | null) =>
    evaluatePosVersionPolicy({ globalMinimum, orgEnforced, clientVersion });

  it("no global minimum → never enforced, whatever the organization flag or client says", () => {
    for (const client of [null, "0.0.1", "9.9.9"]) {
      for (const flag of [true, false]) expect(d(null, flag, client)).toMatchObject({ enforced: false, supported: true, code: null });
    }
  });

  it("organization flag off (default) → not enforced", () => {
    expect(d("1.5.0", false, null)).toMatchObject({ enforced: false, supported: true });
    expect(d("1.5.0", false, "1.0.0")).toMatchObject({ enforced: false, supported: true });
  });

  it("flag on: missing / invalid version → unsupported (pos_version_missing)", () => {
    expect(d("1.5.0", true, null)).toMatchObject({ enforced: true, supported: false, code: "pos_version_missing" });
    expect(d("1.5.0", true, "v1.6.0")).toMatchObject({ supported: false, code: "pos_version_missing" });
  });

  it("flag on: lower → unsupported; equal / higher → supported (strict SemVer incl. pre-release)", () => {
    expect(d("1.5.0", true, "1.4.9")).toMatchObject({ supported: false, code: "pos_version_below_minimum", clientVersion: "1.4.9", minimumVersion: "1.5.0" });
    expect(d("1.5.0", true, "1.5.0-rc.1")).toMatchObject({ supported: false, code: "pos_version_below_minimum" });
    expect(d("1.5.0", true, "1.5.0")).toMatchObject({ enforced: true, supported: true, code: null });
    expect(d("1.5.0", true, "1.10.0")).toMatchObject({ supported: true });
    expect(d("1.5.0", true, "2.0.0")).toMatchObject({ supported: true });
  });

  it("invalid global minimum is ignored (no enforcement)", () => {
    expect(readGlobalMinimumPosVersion({ CAISTY_POS_MIN_SUPPORTED_VERSION: "1.5" })).toBeNull();
    expect(readGlobalMinimumPosVersion({ CAISTY_POS_MIN_SUPPORTED_VERSION: "  " })).toBeNull();
    expect(readGlobalMinimumPosVersion({})).toBeNull();
    expect(readGlobalMinimumPosVersion({ CAISTY_POS_MIN_SUPPORTED_VERSION: " 1.5.0 " })).toBe("1.5.0");
    expect(d("1.5", true, null)).toMatchObject({ enforced: false, supported: true });
  });

  it("reads the version header (case-insensitive name as delivered by Fastify, arrays, junk)", () => {
    expect(readClientPosVersion({ "x-caisty-pos-version": "1.5.0" })).toBe("1.5.0");
    expect(readClientPosVersion({ "x-caisty-pos-version": ["1.6.0", "1.0.0"] })).toBe("1.6.0");
    expect(readClientPosVersion({ "x-caisty-pos-version": "latest" })).toBeNull();
    expect(readClientPosVersion({})).toBeNull();
    expect(readClientPosVersion(undefined)).toBeNull();
  });
});

describe("TAX.1 R2 per-request check", () => {
  it("no global minimum → no database read at all", async () => {
    const { statements } = fakeDb();
    __setPosVersionPolicyDepsForTests({ env: {} });
    expect(await checkPosVersionForOrg(ORG, null)).toMatchObject({ status: "ok", decision: { enforced: false, supported: true } });
    expect(statements).toHaveLength(0);
  });

  it("global minimum + no row (every existing organization) → not enforced", async () => {
    fakeDb([]);
    __setPosVersionPolicyDepsForTests({ env: { CAISTY_POS_MIN_SUPPORTED_VERSION: "1.5.0" } });
    expect(await checkPosVersionForOrg(ORG, null)).toMatchObject({ status: "ok", decision: { enforced: false, supported: true } });
  });

  it("global minimum + migration 059 missing → not enforced (nobody can have opted in)", async () => {
    fakeDb([], { storage: false });
    __setPosVersionPolicyDepsForTests({ env: { CAISTY_POS_MIN_SUPPORTED_VERSION: "1.5.0" } });
    expect(await checkPosVersionForOrg(ORG, "1.0.0")).toMatchObject({ status: "ok", decision: { enforced: false } });
  });

  it("global minimum + organization opted in → lower refused, equal accepted", async () => {
    fakeDb([{ org_id: ORG, min_version_enforced: true, change_source: "admin", revision: 2, updated_at: "2026-12-09T10:00:00.000Z" }]);
    __setPosVersionPolicyDepsForTests({ env: { CAISTY_POS_MIN_SUPPORTED_VERSION: "1.5.0" } });
    expect(await checkPosVersionForOrg(ORG, "1.4.0")).toMatchObject({ status: "ok", decision: { supported: false } });
    expect(await checkPosVersionForOrg(ORG, null)).toMatchObject({ status: "ok", decision: { supported: false, code: "pos_version_missing" } });
    expect(await checkPosVersionForOrg(ORG, "1.5.0")).toMatchObject({ status: "ok", decision: { supported: true, enforced: true } });
  });

  it("unreadable setting while a global minimum is set → unavailable (never 'allowed')", async () => {
    fakeDb([], { readThrows: true });
    __setPosVersionPolicyDepsForTests({ env: { CAISTY_POS_MIN_SUPPORTED_VERSION: "1.5.0" } });
    expect(await checkPosVersionForOrg(ORG, "9.0.0")).toEqual({ status: "unavailable", minimumVersion: "1.5.0" });
    fakeDb([], { probeThrows: true });
    expect((await loadOrgPosVersionPolicy(ORG)).source).toBe("unavailable");
  });
});

describe("TAX.1 R2 superadmin change", () => {
  const base = { orgId: ORG, adminUserId: ADMIN, reason: "R2 opt-in approved by the owner" };

  it("validation: explicit boolean, reason, revision, administrator", async () => {
    fakeDb();
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: 0, minVersionEnforced: "yes" })).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: 0, minVersionEnforced: true, reason: "short" })).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: -1, minVersionEnforced: true })).toMatchObject({ ok: false, code: "invalid_request" });
    expect(await saveOrgPosVersionPolicy({ ...base, adminUserId: "", expectedRevision: 0, minVersionEnforced: true })).toMatchObject({ ok: false, code: "invalid_request" });
  });

  it("opt-in (insert rev 1), opt-out (update rev 2), stale revision → conflict", async () => {
    const { rows } = fakeDb();
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: 0, minVersionEnforced: true })).toMatchObject({ ok: true, policy: { revision: 1, minVersionEnforced: true, changeSource: "admin" } });
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: 0, minVersionEnforced: false })).toMatchObject({ ok: false, code: "revision_conflict" });
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: 1, minVersionEnforced: false })).toMatchObject({ ok: true, policy: { revision: 2, minVersionEnforced: false } });
    expect(rows[0]).toMatchObject({ revision: 2, min_version_enforced: false });
  });

  it("without migration 059 → refused with a clear code; unknown organization → org_not_found", async () => {
    fakeDb([], { storage: false });
    expect(await saveOrgPosVersionPolicy({ ...base, expectedRevision: 0, minVersionEnforced: true })).toMatchObject({ ok: false, code: "policy_storage_missing" });
    fakeDb();
    expect(await saveOrgPosVersionPolicy({ ...base, orgId: "44444444-4444-4444-8444-444444444444", expectedRevision: 0, minVersionEnforced: true })).toMatchObject({ ok: false, code: "org_not_found" });
  });
});

describe("TAX.1 R2 onboarding default", () => {
  function onboardingExec(opts: { storage?: boolean } = {}) {
    const statements: string[] = [];
    const stored = new Map<string, boolean>();
    const execute = async (query: unknown) => {
      const { text, params } = render(query);
      statements.push(text);
      if (text.includes("attname = 'legacy_checkout_blocked'")) return [{ ok: true, policy: true }];
      if (text.includes("refund_events_storage")) return [{ refund_events_storage: true, refund_idempotency_index: true, original_lines_storage: true, receipt_immutability: true }];
      if (text.includes("INSERT INTO org_financial_gates")) return [{ org_id: params[0] }];
      if (text.includes("FROM org_financial_gates WHERE")) return [{ checkout_inclusive_vat_ready: true, cloud_pos_refund_ready: true }];
      if (text.includes("to_regclass('public.org_pos_version_policy')")) return [{ ok: opts.storage ?? true }];
      if (text.includes("INSERT INTO org_pos_version_policy")) {
        expect(text).toContain("'onboarding'");
        stored.set(String(params[0]), true);
        return [{ org_id: params[0] }];
      }
      if (text.includes("FROM org_pos_version_policy WHERE")) return stored.has(String(params[0])) ? [{ min_version_enforced: true }] : [];
      return [];
    };
    return { execute, statements, stored };
  }

  it("no global minimum → nothing written, nothing enforced", async () => {
    const f = onboardingExec();
    expect(await initializeNewOrganizationPosVersionPolicy(f.execute, ORG, null)).toEqual({ minVersionEnforced: false, globalMinimumVersion: null, created: false });
    expect(f.statements).toHaveLength(0);
  });

  it("global minimum set → organization enforced from creation (onboarding row)", async () => {
    const f = onboardingExec();
    expect(await initializeNewOrganizationPosVersionPolicy(f.execute, ORG, "1.5.0")).toEqual({ minVersionEnforced: true, globalMinimumVersion: "1.5.0", created: true });
    expect(f.stored.get(ORG)).toBe(true);
  });

  it("global minimum set but 059 missing → fail closed (organization creation rolls back)", async () => {
    const f = onboardingExec({ storage: false });
    await expect(initializeNewOrganizationPosVersionPolicy(f.execute, ORG, "1.5.0")).rejects.toBeInstanceOf(FinancialOnboardingError);
  });

  it("createOrganizationWithFinancialDefaults: default (env unset) unchanged; with a minimum both rows in the same transaction", async () => {
    const run = async (min: string | null) => {
      const f = onboardingExec();
      const deps: OrganizationCreationDeps = {
        transaction: (fn) => fn({ insertOrg: async (v) => ({ id: ORG, ...v }) as never, execute: f.execute }),
        globalMinimumPosVersion: () => min,
      };
      return { result: await createOrganizationWithFinancialDefaults({ name: "N", slug: "n" }, deps), f };
    };
    const off = await run(null);
    expect(off.result.posVersion).toEqual({ minVersionEnforced: false, globalMinimumVersion: null, created: false });
    expect(off.f.statements.some((s) => s.includes("org_pos_version_policy"))).toBe(false);
    const on = await run("1.5.0");
    expect(on.result.financial.checkoutInclusiveVatReady).toBe(true);
    expect(on.result.posVersion).toMatchObject({ minVersionEnforced: true, created: true });
  });
});

describe("TAX.1 R2 migration 059 (written, not applied)", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "drizzle");
  const up = readFileSync(join(dir, "059_org_pos_version_policy.sql"), "utf8");
  const down = readFileSync(join(dir, "059_org_pos_version_policy.down.sql"), "utf8");

  it("default off, no backfill, audited, append-only events, onboarding only in the creating transaction", () => {
    expect(up).toMatch(/min_version_enforced BOOLEAN NOT NULL DEFAULT FALSE/);
    expect(up).not.toMatch(/INSERT INTO org_pos_version_policy\s*\(/);
    expect(up).toMatch(/SECURITY DEFINER/);
    expect(up).toMatch(/receipt_presentation_append_only/);
    expect(up).toMatch(/pg_current_xact_id/);
    expect(up).toMatch(/GRANT SELECT ON org_pos_version_policy_events TO caisty_app/);
    expect(up).not.toMatch(/GRANT[^;]*DELETE/);
    expect(down).toMatch(/rollback refused while an organization enforces/);
  });
});
