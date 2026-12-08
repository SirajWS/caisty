import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Static checks of migrations 053 (REPORTS.PRODUCT.IDENTITY.1) and 054
 * (RECEIPT.IMMUTABILITY.DB.1): no historical row is rewritten, grants and
 * triggers match the documented design, and the down files undo only their own
 * objects. The live behaviour is covered by the pg-integration tests.
 */
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), "../../../drizzle");
const read = (name: string) => readFileSync(join(drizzleDir, name), "utf8");
/** SQL without `--` comments, lower-cased, whitespace collapsed. */
const code = (name: string) =>
  read(name)
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .toLowerCase();

describe("053 / 054 migration files", () => {
  it("exist with down and verify files, numbered after 052", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    for (const name of [
      "053_receipt_line_catalog_product.sql",
      "053_receipt_line_catalog_product.down.sql",
      "053_verify.sql",
      "054_receipt_immutability.sql",
      "054_receipt_immutability.down.sql",
      "054_verify.sql",
    ]) {
      expect(files).toContain(name);
    }
    expect(files.indexOf("052_org_financial_gates.sql")).toBeLessThan(
      files.indexOf("053_receipt_line_catalog_product.sql"),
    );
  });

  it("053 only adds a nullable column and an index (no backfill, no foreign key, no grant change)", () => {
    const sql = code("053_receipt_line_catalog_product.sql");
    expect(sql).toContain("alter table pos_receipt_original_lines add column if not exists catalog_product_id uuid;");
    expect(sql).toContain("on pos_receipt_original_lines (org_id, catalog_product_id)");
    expect(sql).not.toMatch(/\bupdate\b|\bdelete\b|\binsert\b|uuid not null|set not null|references|\bgrant\b|\brevoke\b/);
  });

  it("054 rewrites no data and grants caisty_app UPDATE only on the written columns", () => {
    const sql = code("054_receipt_immutability.sql");
    expect(sql).not.toMatch(/\bupdate (pos_|public\.)|\bdelete from\b|\binsert into\b|\btruncate (table )?pos_/);
    expect(sql).toContain("revoke update on pos_receipts, pos_sale_payments from caisty_app;");
    expect(sql).toContain(
      "grant update (status, updated_at, local_order_id, receipt_number, fiscal_status, sync_batch_id) on pos_receipts to caisty_app;",
    );
    expect(sql).toContain(
      "grant update (method, updated_at, local_order_id, local_receipt_id, sync_batch_id) on pos_sale_payments to caisty_app;",
    );
    for (const column of ["gross_cents", "net_cents", "tax_cents", "currency", "sold_at", "paid_at", "amount_cents", "financial_calculation_version", "org_id", "device_id", "local_receipt_id", "local_payment_id", "created_at"]) {
      expect(sql).toContain(`new.${column} is distinct from old.${column}`);
    }
    expect(sql).toContain("before update or delete on pos_receipt_original_lines");
    expect(sql).toContain("before update or delete on pos_receipt_events");
    expect(sql).toContain("errcode = 'insufficient_privilege'");
    expect(sql).not.toMatch(/security definer/);
    // Existing audit protections are not touched.
    expect(sql).not.toMatch(/employee_auth_events|org_receipt_branding|pos_receipt_presentation|org_financial_gate|receipt_presentation_append_only/);
  });

  it("054 down drops only its own triggers / functions and restores table-level UPDATE", () => {
    const sql = code("054_receipt_immutability.down.sql");
    expect(sql).toContain("grant update on pos_receipts, pos_sale_payments to caisty_app;");
    expect(sql).not.toMatch(/\bdrop table\b|\bupdate pos_|\bdelete from\b/);
    const dropped = [...sql.matchAll(/drop (trigger|function) if exists (\w+)/g)].map((m) => m[2]);
    expect(dropped.every((name) => /immutab|append_only|no_truncate/.test(name))).toBe(true);
    expect(dropped).not.toContain("receipt_presentation_append_only");
  });
});
