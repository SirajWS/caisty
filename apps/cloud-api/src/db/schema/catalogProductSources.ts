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

import { orgs } from "./orgs.js";
import { catalogProducts } from "./catalogProducts.js";

export const catalogProductSources = pgTable(
  "catalog_product_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id").notNull(),
    localProductId: text("local_product_id").notNull(),
    productId: uuid("product_id")
      .notNull()
      .references(() => catalogProducts.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    uqOrgDeviceLocal: uniqueIndex("uq_catalog_product_sources_org_device_local").on(
      t.orgId,
      t.deviceId,
      t.localProductId,
    ),
    idxProduct: index("idx_catalog_product_sources_product").on(t.productId),
  }),
);

export const catalogProductImages = pgTable(
  "catalog_product_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => catalogProducts.id, {
      onDelete: "set null",
    }),
    contentType: varchar("content_type", { length: 64 }).notNull(),
    byteSize: integer("byte_size").notNull(),
    width: integer("width"),
    height: integer("height"),
    storageKey: text("storage_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    idxOrgCreated: index("idx_catalog_product_images_org").on(t.orgId, t.createdAt),
  }),
);

export type CatalogProductSource = typeof catalogProductSources.$inferSelect;
export type CatalogProductImage = typeof catalogProductImages.$inferSelect;
