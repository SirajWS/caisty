import { pgTable, uuid, char, varchar, integer, timestamp, primaryKey } from "drizzle-orm/pg-core";
import { orgs } from "./orgs.js";

/**
 * RECEIPT.BRANDING.CLOUD.1 — migration 050. One current branding row per
 * organization (versioned; no DELETE / TRUNCATE) and its append-only history
 * written by a database trigger. Image references point into
 * org_receipt_assets of the same organization (composite foreign keys in SQL).
 * Queries must be guarded by `receiptBrandingStorageAvailable()` until 050 is
 * applied.
 */
export const orgReceiptBranding = pgTable("org_receipt_branding", {
  orgId: uuid("org_id")
    .primaryKey()
    .references(() => orgs.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  logoSha256: char("logo_sha256", { length: 64 }),
  footerImageSha256: char("footer_image_sha256", { length: 64 }),
  footerNote: varchar("footer_note", { length: 500 }),
  footerPromoText: varchar("footer_promo_text", { length: 500 }),
  updatedByCustomerId: uuid("updated_by_customer_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orgReceiptBrandingHistory = pgTable(
  "org_receipt_branding_history",
  {
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    logoSha256: char("logo_sha256", { length: 64 }),
    footerImageSha256: char("footer_image_sha256", { length: 64 }),
    footerNote: varchar("footer_note", { length: 500 }),
    footerPromoText: varchar("footer_promo_text", { length: 500 }),
    updatedByCustomerId: uuid("updated_by_customer_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.orgId, t.version] }) }),
);

export type OrgReceiptBrandingRow = typeof orgReceiptBranding.$inferSelect;
