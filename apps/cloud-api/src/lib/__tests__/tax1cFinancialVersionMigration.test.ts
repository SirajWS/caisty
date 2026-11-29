import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const drizzleDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../drizzle",
);

const sql = readFileSync(
  join(drizzleDir, "041_pos_receipts_financial_calculation_version.sql"),
  "utf8",
);

describe("041 financial calculation version migration", () => {
  it("is numbered after 040 and is additive", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain("040_catalog_product_deleted_at.sql");
    expect(files).toContain("041_pos_receipts_financial_calculation_version.sql");
    expect(files.indexOf("040_catalog_product_deleted_at.sql")).toBeLessThan(
      files.indexOf("041_pos_receipts_financial_calculation_version.sql"),
    );
  });

  it("adds a nullable version without defaulting history to 1 or rewriting amounts", () => {
    const lower = sql.toLowerCase();
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS financial_calculation_version INTEGER");
    expect(sql).toContain("financial_calculation_version IS NULL");
    expect(sql).toContain("financial_calculation_version IN (1, 2)");
    expect(sql).not.toContain("DEFAULT 1");
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("drop column");
    expect(lower).not.toContain("delete from");
    expect(lower).not.toContain("update pos_receipts");
    expect(lower).not.toContain("update pos_orders");
    expect(lower).not.toContain("update pos_order_lines");
    expect(lower).not.toContain("update pos_sale_payments");
    expect(lower).not.toContain("update pos_receipt_events");
  });
});
