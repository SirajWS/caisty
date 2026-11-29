import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const drizzleDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../drizzle",
);

const sql = readFileSync(join(drizzleDir, "042_pos_receipt_original_lines.sql"), "utf8");

describe("042 original line snapshot migration", () => {
  it("is numbered after 041 and is additive", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    expect(files).toContain("041_pos_receipts_financial_calculation_version.sql");
    expect(files).toContain("042_pos_receipt_original_lines.sql");
    expect(files.indexOf("041_pos_receipts_financial_calculation_version.sql")).toBeLessThan(
      files.indexOf("042_pos_receipt_original_lines.sql"),
    );
  });

  it("creates a dedicated snapshot table without rewriting financial history", () => {
    const lower = sql.toLowerCase();
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS pos_receipt_original_lines");
    expect(sql).toContain("REFERENCES pos_receipts(id) ON DELETE CASCADE");
    expect(sql).toContain("pre_discount_gross_cents");
    expect(sql).toContain("item_discount_cents");
    expect(sql).toContain("cart_discount_cents");
    expect(sql).toContain("final_gross_cents");
    expect(lower).not.toContain("drop table");
    expect(lower).not.toContain("update pos_receipts");
    expect(lower).not.toContain("update pos_order_lines");
    expect(lower).not.toContain("update pos_sale_payments");
    expect(lower).not.toContain("update pos_receipt_events");
    expect(lower).not.toContain("insert into pos_receipt_original_lines");
  });
});
