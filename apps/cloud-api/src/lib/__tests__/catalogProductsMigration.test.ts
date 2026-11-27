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
