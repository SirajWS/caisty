import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const drizzleDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../drizzle",
);

const sql = readFileSync(join(drizzleDir, "037_catalog_products.sql"), "utf8");
const sql038 = readFileSync(join(drizzleDir, "038_catalog_pos_sources.sql"), "utf8");
const sql039 = readFileSync(join(drizzleDir, "039_catalog_product_availability.sql"), "utf8");
const sql040 = readFileSync(join(drizzleDir, "040_catalog_product_deleted_at.sql"), "utf8");

describe("037 catalog products migration", () => {
  it("is numbered after 036 and is additive", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain("036_device_archived_at.sql");
    expect(files).toContain("037_catalog_products.sql");
    expect(files.indexOf("036_device_archived_at.sql")).toBeLessThan(
      files.indexOf("037_catalog_products.sql"),
    );
  });

  it("does not mutate financial tables or drop existing data", () => {
    const lower = sql.toLowerCase();
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS catalog_categories");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS catalog_products");
    expect(sql).toContain("ON DELETE RESTRICT");
    expect(sql).toContain("price_cents INTEGER NOT NULL");
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("drop column");
    expect(lower).not.toContain("delete from");
    expect(lower).not.toContain("update pos_");
    expect(lower).not.toContain("alter table pos_");
    expect(sql).not.toContain("REFERENCES pos_orders");
    expect(sql).not.toContain("REFERENCES pos_receipts");
    expect(sql).not.toContain("REFERENCES pos_sale_payments");
  });
});

describe("038 catalog POS sources migration", () => {
  it("is numbered after 037 and is additive", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain("038_catalog_pos_sources.sql");
    expect(files.indexOf("037_catalog_products.sql")).toBeLessThan(
      files.indexOf("038_catalog_pos_sources.sql"),
    );
  });

  it("does not mutate financial tables", () => {
    const lower = sql038.toLowerCase();
    expect(sql038).toContain("CREATE TABLE IF NOT EXISTS catalog_product_sources");
    expect(sql038).toContain("CREATE TABLE IF NOT EXISTS catalog_product_images");
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("update pos_");
    expect(sql038).not.toContain("REFERENCES pos_orders");
  });
});

describe("039 catalog product availability migration", () => {
  it("is numbered after 038 and is additive", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain("039_catalog_product_availability.sql");
    expect(files.indexOf("038_catalog_pos_sources.sql")).toBeLessThan(
      files.indexOf("039_catalog_product_availability.sql"),
    );
  });

  it("defaults existing products to all devices and does not mutate financial tables", () => {
    const lower = sql039.toLowerCase();
    expect(sql039).toContain("ADD COLUMN IF NOT EXISTS availability_mode");
    expect(sql039).toContain("DEFAULT 'all_devices'");
    expect(sql039).toContain("CREATE TABLE IF NOT EXISTS catalog_product_devices");
    expect(sql039).toContain("REFERENCES devices(id) ON DELETE CASCADE");
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("update pos_");
    expect(sql039).not.toContain("REFERENCES pos_orders");
  });
});

describe("040 catalog product deleted_at migration", () => {
  it("is numbered after 039 and is additive", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain("040_catalog_product_deleted_at.sql");
    expect(files.indexOf("039_catalog_product_availability.sql")).toBeLessThan(
      files.indexOf("040_catalog_product_deleted_at.sql"),
    );
  });

  it("adds a nullable deleted_at marker without mutating financial tables or media", () => {
    const lower = sql040.toLowerCase();
    expect(sql040).toContain("ADD COLUMN IF NOT EXISTS deleted_at");
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("drop column");
    expect(lower).not.toContain("delete from");
    expect(lower).not.toContain("update pos_");
    expect(sql040).not.toContain("REFERENCES pos_orders");
    expect(sql040).not.toContain("catalog-media");
  });
});
