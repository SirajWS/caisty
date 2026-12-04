/**
 * EMP.OWNER.1 — Organization ownership (merchant-owner) model.
 *
 * Before EMP.OWNER.1 every active portal customer of an org counted as owner.
 * Now ownership is an explicit `organization_owners` row (one per org):
 *  - set at signup for the customer that created the org;
 *  - backfilled (migration 046) only for orgs with exactly one customer;
 *  - lazily claimed by the sole customer of an org if the row is missing;
 *  - otherwise unassigned → fail closed (no guessing among several customers).
 *
 * Employee ADMIN, device auth and POS sessions never imply ownership.
 * The store is injectable so the policy is unit-testable without a database.
 */

import { count, eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { customers } from "../../db/schema/customers.js";
import {
  organizationOwners,
  type OrganizationOwnerSource,
} from "../../db/schema/organizationOwners.js";

export type OrganizationOwnerStore = {
  /** Owner customer id for the org, or null when unassigned. */
  loadOwnerCustomerId(orgId: string): Promise<string | null>;
  /** Number of customer rows that belong to the org. */
  countOrgCustomers(orgId: string): Promise<number>;
  /** Insert-if-absent; never overwrites an existing owner. */
  insertOwnerIfAbsent(
    orgId: string,
    customerId: string,
    source: OrganizationOwnerSource,
  ): Promise<void>;
};

export type OwnershipDecision =
  | { owner: true; claimed: boolean }
  | { owner: false; code: "NOT_ORG_OWNER" | "OWNER_UNASSIGNED" };

/** Pure decision for a customer that is already verified to belong to `orgId`. */
export function decideOwnership(input: {
  customerId: string;
  ownerCustomerId: string | null;
  orgCustomerCount: number;
}): OwnershipDecision | { owner: "claim" } {
  if (input.ownerCustomerId) {
    return input.ownerCustomerId === input.customerId
      ? { owner: true, claimed: false }
      : { owner: false, code: "NOT_ORG_OWNER" };
  }
  // No owner row: only an org's sole customer is unambiguously its owner.
  if (input.orgCustomerCount === 1) return { owner: "claim" };
  return { owner: false, code: "OWNER_UNASSIGNED" };
}

/**
 * Resolves ownership for `customerId` (already verified as a member of `orgId`).
 * Race-safe: a claim is insert-if-absent and the stored owner is re-read.
 * Store errors propagate so callers can fail closed.
 */
export async function resolveOrganizationOwnership(
  input: { customerId: string; orgId: string },
  store: OrganizationOwnerStore = dbOrganizationOwnerStore,
): Promise<OwnershipDecision> {
  const ownerCustomerId = await store.loadOwnerCustomerId(input.orgId);
  const orgCustomerCount = ownerCustomerId ? 0 : await store.countOrgCustomers(input.orgId);
  const decision = decideOwnership({
    customerId: input.customerId,
    ownerCustomerId,
    orgCustomerCount,
  });
  if (decision.owner !== "claim") return decision;

  await store.insertOwnerIfAbsent(input.orgId, input.customerId, "sole_customer_claim");
  const stored = await store.loadOwnerCustomerId(input.orgId);
  if (stored === input.customerId) return { owner: true, claimed: true };
  return { owner: false, code: stored ? "NOT_ORG_OWNER" : "OWNER_UNASSIGNED" };
}

/**
 * Signup hook: the customer that just created a new org becomes its owner.
 * Non-fatal — signup must keep working even before migration 046 is applied;
 * ownership then resolves later (sole-customer claim) or fails closed.
 */
export async function recordInitialOrganizationOwner(
  input: {
    orgId: string | null | undefined;
    customerId: string | null | undefined;
    log?: { warn: (obj: unknown, msg?: string) => void };
  },
  store: OrganizationOwnerStore = dbOrganizationOwnerStore,
): Promise<boolean> {
  const orgId = String(input.orgId || "").trim();
  const customerId = String(input.customerId || "").trim();
  if (!orgId || !customerId) return false;
  try {
    await store.insertOwnerIfAbsent(orgId, customerId, "signup");
    return true;
  } catch (err) {
    input.log?.warn(
      { orgId, err: err instanceof Error ? err.message : String(err) },
      "EMP.OWNER.1: could not record organization owner at signup",
    );
    return false;
  }
}

export const dbOrganizationOwnerStore: OrganizationOwnerStore = {
  async loadOwnerCustomerId(orgId) {
    const [row] = await db
      .select({ customerId: organizationOwners.customerId })
      .from(organizationOwners)
      .where(eq(organizationOwners.orgId, orgId))
      .limit(1);
    return row?.customerId ?? null;
  },
  async countOrgCustomers(orgId) {
    const [row] = await db
      .select({ n: count() })
      .from(customers)
      .where(eq(customers.orgId, orgId));
    return Number(row?.n ?? 0);
  },
  async insertOwnerIfAbsent(orgId, customerId, source) {
    await db
      .insert(organizationOwners)
      .values({ orgId, customerId, source })
      .onConflictDoNothing();
  },
};
