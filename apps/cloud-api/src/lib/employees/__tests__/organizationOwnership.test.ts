/**
 * EMP.OWNER.1 — Organization ownership model (in-memory store, no database).
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  decideOwnership,
  recordInitialOrganizationOwner,
  resolveOrganizationOwnership,
  type OrganizationOwnerStore,
} from "../organizationOwnership.js";
import {
  MERCHANT_OWNER_REQUIRED_OPERATIONS,
  employeeAdminIsMerchantOwner,
  orgMembershipImpliesOwnership,
  requireMerchantOwner,
  type MerchantOwnerAuthDeps,
} from "../merchantOwnerAuth.js";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";

function memoryStore(init: { owners?: Record<string, string>; counts?: Record<string, number> } = {}) {
  const owners = new Map(Object.entries(init.owners ?? {}));
  const counts = new Map(Object.entries(init.counts ?? {}));
  const inserts: { orgId: string; customerId: string; source: string }[] = [];
  const store: OrganizationOwnerStore = {
    loadOwnerCustomerId: vi.fn(async (orgId: string) => owners.get(orgId) ?? null),
    countOrgCustomers: vi.fn(async (orgId: string) => counts.get(orgId) ?? 0),
    insertOwnerIfAbsent: vi.fn(async (orgId: string, customerId: string, source: string) => {
      inserts.push({ orgId, customerId, source });
      if (!owners.has(orgId)) owners.set(orgId, customerId);
    }),
  };
  return { store, owners, inserts };
}

describe("EMP.OWNER.1 ownership decision (pure)", () => {
  it("recorded owner matches only that customer", () => {
    expect(decideOwnership({ customerId: OWNER, ownerCustomerId: OWNER, orgCustomerCount: 3 })).toEqual({
      owner: true,
      claimed: false,
    });
    expect(decideOwnership({ customerId: MEMBER, ownerCustomerId: OWNER, orgCustomerCount: 3 })).toEqual({
      owner: false,
      code: "NOT_ORG_OWNER",
    });
  });

  it("unassigned org: only a sole customer may claim; several customers fail closed", () => {
    expect(decideOwnership({ customerId: OWNER, ownerCustomerId: null, orgCustomerCount: 1 })).toEqual({
      owner: "claim",
    });
    for (const n of [0, 2, 5]) {
      expect(decideOwnership({ customerId: OWNER, ownerCustomerId: null, orgCustomerCount: n })).toEqual({
        owner: false,
        code: "OWNER_UNASSIGNED",
      });
    }
  });

  it("membership and employee ADMIN never imply ownership", () => {
    expect(orgMembershipImpliesOwnership()).toBe(false);
    expect(employeeAdminIsMerchantOwner()).toBe(false);
    expect(MERCHANT_OWNER_REQUIRED_OPERATIONS).toContain("device.assign_employees");
  });
});

describe("EMP.OWNER.1 ownership resolution", () => {
  it("recorded owner is admitted without writes", async () => {
    const { store, inserts } = memoryStore({ owners: { [ORG]: OWNER } });
    await expect(resolveOrganizationOwnership({ customerId: OWNER, orgId: ORG }, store)).resolves.toEqual({
      owner: true,
      claimed: false,
    });
    expect(inserts).toHaveLength(0);
  });

  it("another customer of the same org is refused", async () => {
    const { store } = memoryStore({ owners: { [ORG]: OWNER } });
    await expect(resolveOrganizationOwnership({ customerId: MEMBER, orgId: ORG }, store)).resolves.toEqual({
      owner: false,
      code: "NOT_ORG_OWNER",
    });
  });

  it("sole customer of an unassigned org claims ownership once", async () => {
    const { store, inserts, owners } = memoryStore({ counts: { [ORG]: 1 } });
    await expect(resolveOrganizationOwnership({ customerId: OWNER, orgId: ORG }, store)).resolves.toEqual({
      owner: true,
      claimed: true,
    });
    expect(inserts).toEqual([{ orgId: ORG, customerId: OWNER, source: "sole_customer_claim" }]);
    expect(owners.get(ORG)).toBe(OWNER);
  });

  it("org with several customers and no owner stays unassigned (no guessing, no writes)", async () => {
    const { store, inserts } = memoryStore({ counts: { [ORG]: 2 } });
    await expect(resolveOrganizationOwnership({ customerId: OWNER, orgId: ORG }, store)).resolves.toEqual({
      owner: false,
      code: "OWNER_UNASSIGNED",
    });
    expect(inserts).toHaveLength(0);
  });

  it("a lost claim race resolves to the stored owner", async () => {
    const { store, owners } = memoryStore({ counts: { [ORG]: 1 } });
    store.insertOwnerIfAbsent = vi.fn(async () => {
      owners.set(ORG, MEMBER); // concurrent winner
    });
    await expect(resolveOrganizationOwnership({ customerId: OWNER, orgId: ORG }, store)).resolves.toEqual({
      owner: false,
      code: "NOT_ORG_OWNER",
    });
  });
});

describe("EMP.OWNER.1 signup owner recording", () => {
  it("records the signing-up customer as owner", async () => {
    const { store, inserts } = memoryStore();
    await expect(recordInitialOrganizationOwner({ orgId: ORG, customerId: OWNER }, store)).resolves.toBe(true);
    expect(inserts).toEqual([{ orgId: ORG, customerId: OWNER, source: "signup" }]);
  });

  it("never breaks signup when the owner store is unavailable", async () => {
    const { store } = memoryStore();
    store.insertOwnerIfAbsent = vi.fn(async () => {
      throw new Error('relation "organization_owners" does not exist');
    });
    const warn = vi.fn();
    await expect(
      recordInitialOrganizationOwner({ orgId: ORG, customerId: OWNER, log: { warn } }, store),
    ).resolves.toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("ignores missing ids", async () => {
    const { store, inserts } = memoryStore();
    await expect(recordInitialOrganizationOwner({ orgId: null, customerId: OWNER }, store)).resolves.toBe(false);
    await expect(recordInitialOrganizationOwner({ orgId: ORG, customerId: "" }, store)).resolves.toBe(false);
    expect(inserts).toHaveLength(0);
  });
});

describe("EMP.OWNER.1 requireMerchantOwner", () => {
  function deps(
    customer: { id: string; orgId: string | null; portalStatus: string; email?: string } | null,
    store: OrganizationOwnerStore,
    tokenOrg = ORG,
  ): MerchantOwnerAuthDeps {
    return {
      verifyToken: (raw: string) => {
        if (raw !== "good") throw new Error("bad token");
        return { customerId: customer?.id ?? OWNER, orgId: tokenOrg } as never;
      },
      loadCustomer: vi.fn(async () => (customer ? { email: null, ...customer } : null)),
      ownerStore: store,
    };
  }
  const auth = { authorization: "Bearer good" };

  it("admits the recorded organization owner", async () => {
    const { store } = memoryStore({ owners: { [ORG]: OWNER } });
    const r = await requireMerchantOwner(auth, deps({ id: OWNER, orgId: ORG, portalStatus: "active" }, store));
    expect(r).toMatchObject({
      ok: true,
      actor: { actorType: "merchant_owner", customerId: OWNER, orgId: ORG, ownership: "organization_owner" },
    });
  });

  it("refuses an active non-owner customer of the same org (403 NOT_ORG_OWNER)", async () => {
    const { store } = memoryStore({ owners: { [ORG]: OWNER }, counts: { [ORG]: 2 } });
    const r = await requireMerchantOwner(auth, deps({ id: MEMBER, orgId: ORG, portalStatus: "active" }, store));
    expect(r).toMatchObject({ ok: false, statusCode: 403, code: "NOT_ORG_OWNER" });
  });

  it("refuses when the org has no verified owner (403 OWNER_UNASSIGNED)", async () => {
    const { store } = memoryStore({ counts: { [ORG]: 3 } });
    const r = await requireMerchantOwner(auth, deps({ id: OWNER, orgId: ORG, portalStatus: "active" }, store));
    expect(r).toMatchObject({ ok: false, statusCode: 403, code: "OWNER_UNASSIGNED" });
  });

  it("fails closed when ownership cannot be read (503)", async () => {
    const { store } = memoryStore();
    store.loadOwnerCustomerId = vi.fn(async () => {
      throw new Error("db down");
    });
    const r = await requireMerchantOwner(auth, deps({ id: OWNER, orgId: ORG, portalStatus: "active" }, store));
    expect(r).toMatchObject({ ok: false, statusCode: 503, code: "OWNERSHIP_UNAVAILABLE" });
  });

  it("keeps the existing token / org / status checks before ownership", async () => {
    const { store } = memoryStore({ owners: { [ORG]: OWNER } });
    const active = { id: OWNER, orgId: ORG, portalStatus: "active" };
    expect(await requireMerchantOwner({}, deps(active, store))).toMatchObject({ statusCode: 401, code: "TOKEN_MISSING" });
    expect(await requireMerchantOwner({ authorization: "Bearer bad" }, deps(active, store))).toMatchObject({
      statusCode: 401,
      code: "TOKEN_INVALID",
    });
    expect(await requireMerchantOwner(auth, deps(null, store))).toMatchObject({ code: "CUSTOMER_NOT_FOUND" });
    expect(await requireMerchantOwner(auth, deps(active, store, OTHER_ORG))).toMatchObject({ code: "ORG_MISMATCH" });
    expect(
      await requireMerchantOwner(auth, deps({ ...active, portalStatus: "pending_verification" }, store)),
    ).toMatchObject({ code: "PORTAL_INACTIVE" });
    expect(store.loadOwnerCustomerId).not.toHaveBeenCalled();
  });
});

describe("EMP.OWNER.1 migration and signup wiring (static)", () => {
  const root = path.resolve(__dirname, "../../../..");
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  it("migration 046 is additive and backfills only sole-customer orgs", () => {
    const sql = read("drizzle/046_organization_owners.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS organization_owners/);
    expect(sql).toMatch(/HAVING COUNT\(\*\) = 1/);
    expect(sql).toMatch(/ON CONFLICT DO NOTHING/);
    // No destructive statements (FK "ON DELETE CASCADE" clauses are fine).
    expect(sql).not.toMatch(/^\s*(UPDATE|DELETE|DROP|TRUNCATE)\b/im);
    expect(sql).not.toMatch(/ALTER TABLE\s+(customers|licenses|devices|orgs)\b/i);
  });

  it("every org-creating signup records the owner", () => {
    for (const rel of ["src/routes/portalAuthRoutes.ts", "src/routes/portal-google-auth.ts"]) {
      expect(read(rel), rel).toMatch(/recordInitialOrganizationOwner\(/);
    }
    const customersRoute = read("src/routes/customers.ts");
    expect(customersRoute).toMatch(/if \(isAdmin\) \{\s*await recordInitialOrganizationOwner\(/);
  });
});
