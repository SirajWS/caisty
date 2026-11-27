import {
  pgTable,
  uuid,
  text,
  varchar,
  integer,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

import { orgs } from "./orgs.js";
import { devices } from "./devices.js";

export const catalogCategories = pgTable(
  "catalog_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    uqOrgLowerName: uniqueIndex("uq_catalog_categories_org_lower_name").on(
      t.orgId,
      sql`lower(${t.name})`,
    ),
    idxOrgUpdated: index("idx_catalog_categories_org_updated").on(
      t.orgId,
      t.updatedAt,
      t.id,
    ),
  }),
);

export const catalogProducts = pgTable(
  "catalog_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => catalogCategories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    priceCents: integer("price_cents").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    imageUrl: text("image_url"),
    status: varchar("status", { length: 16 }).notNull().default("active"),
    availabilityMode: varchar("availability_mode", { length: 32 })
      .notNull()
      .default("all_devices"),
    taxRateBps: integer("tax_rate_bps"),
    baseUnit: text("base_unit"),
    saleUnitLabel: text("sale_unit_label"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    idxOrgUpdated: index("idx_catalog_products_org_updated").on(
      t.orgId,
      t.updatedAt,
      t.id,
    ),
    idxOrgStatus: index("idx_catalog_products_org_status").on(t.orgId, t.status),
    idxOrgCategory: index("idx_catalog_products_org_category").on(
      t.orgId,
      t.categoryId,
    ),
    idxOrgDeleted: index("idx_catalog_products_org_deleted").on(t.orgId, t.deletedAt),
  }),
);

export const catalogProductDevices = pgTable(
  "catalog_product_devices",
  {
    productId: uuid("product_id")
      .notNull()
      .references(() => catalogProducts.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    pk: uniqueIndex("catalog_product_devices_pk").on(t.productId, t.deviceId),
    uqOrgProductDevice: uniqueIndex("uq_catalog_product_devices_org_product_device").on(
      t.orgId,
      t.productId,
      t.deviceId,
    ),
    idxOrgDevice: index("idx_catalog_product_devices_org_device").on(t.orgId, t.deviceId),
  }),
);

export type CatalogCategory = typeof catalogCategories.$inferSelect;
export type CatalogProduct = typeof catalogProducts.$inferSelect;
export type CatalogProductDevice = typeof catalogProductDevices.$inferSelect;
