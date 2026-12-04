/**
 * EMP.OWNER.1 — Explicit merchant-owner of an organization (migration 046).
 *
 * Exactly one owner per org; the owner is a portal customer of that org.
 * Employee roles (incl. ADMIN) never imply ownership.
 */
import { pgTable, uuid, varchar, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { type InferInsertModel, type InferSelectModel } from "drizzle-orm";

import { orgs } from "./orgs.js";
import { customers } from "./customers.js";

export const ORGANIZATION_OWNER_SOURCES = [
  "signup",
  "backfill_sole_customer",
  "sole_customer_claim",
] as const;
export type OrganizationOwnerSource = (typeof ORGANIZATION_OWNER_SOURCES)[number];

export const organizationOwners = pgTable(
  "organization_owners",
  {
    orgId: uuid("org_id")
      .primaryKey()
      .references(() => orgs.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    source: varchar("source", { length: 32 }).notNull().$type<OrganizationOwnerSource>(),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    customerUnique: uniqueIndex("uq_organization_owners_customer").on(t.customerId),
  }),
);

export type OrganizationOwnerRow = InferSelectModel<typeof organizationOwners>;
export type NewOrganizationOwnerRow = InferInsertModel<typeof organizationOwners>;
