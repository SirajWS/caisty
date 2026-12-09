import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Static checks of migration 055 (RECEIPT.IMMUTABILITY.DB.2): no data change,
 * no grant change, delete / truncate triggers on receipts and payments only,
 * and a down file that removes only its own objects. Live behaviour:
 * receiptIntegrity2.pg.integration.test.ts.
 */
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), "../../../drizzle");
const read = (name: string) => readFileSync(join(drizzleDir, name), "utf8");
const code = (name: string) =>
  read(name)
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .toLowerCase();

describe("055 migration files", () => {
  it("exist with down and verify files, numbered after 054", () => {
    const files = readdirSync(drizzleDir).filter((name) => name.endsWith(".sql"));
    for (const name of ["055_receipt_retention.sql", "055_receipt_retention.down.sql", "055_verify.sql"]) {
      expect(files).toContain(name);
    }
    expect(files.indexOf("054_receipt_immutability.sql")).toBeLessThan(files.indexOf("055_receipt_retention.sql"));
    expect(files.filter((name) => name.startsWith("055_") && !name.includes("verify") && !name.includes(".down."))).toEqual([
      "055_receipt_retention.sql",
    ]);
  });

  it("055 rewrites no data, changes no grant and only adds delete / truncate triggers", () => {
    const sql = code("055_receipt_retention.sql");
    expect(sql).not.toMatch(/\bupdate (pos_|public\.)|\bdelete from\b|\binsert into\b|\btruncate (table )?pos_|\bgrant\b|alter table|drop table/);
    expect(sql).toContain("before delete on pos_receipts for each row execute function receipt_retention_no_delete()");
    expect(sql).toContain("before truncate on pos_receipts for each statement execute function receipt_retention_no_delete()");
    expect(sql).toContain("before delete on pos_sale_payments for each row execute function receipt_retention_no_delete()");
    expect(sql).toContain("before truncate on pos_sale_payments for each statement execute function receipt_retention_no_delete()");
    expect(sql).toContain("errcode = 'insufficient_privilege'");
    expect(sql).not.toMatch(/security definer/);
    // Only the database-level declaration counts, never a session setting.
    expect(sql).toContain("from pg_db_role_setting s");
    expect(sql).toContain("s.setrole = 0");
    expect(sql).toContain("'caisty.disposable_test_db=on' = any (s.setconfig)");
    expect(sql).not.toContain("current_setting");
    // 054 objects and other audit protections are not touched.
    expect(sql).not.toMatch(/receipt_immutability_guard_update|receipt_immutability_append_only|employee_auth_events|org_receipt_branding|org_financial_gate/);
  });

  it("055 down drops only its own triggers and functions", () => {
    const sql = code("055_receipt_retention.down.sql");
    expect(sql).not.toMatch(/\bdrop table\b|\bupdate pos_|\bdelete from\b|\bgrant\b|\brevoke\b/);
    const dropped = [...sql.matchAll(/drop (trigger|function) if exists (\w+)/g)].map((m) => m[2]);
    expect(dropped.sort()).toEqual([
      "receipt_retention_disposable_db",
      "receipt_retention_no_delete",
      "trg_pos_receipts_no_delete",
      "trg_pos_receipts_no_truncate",
      "trg_pos_sale_payments_no_delete",
      "trg_pos_sale_payments_no_truncate",
    ]);
  });

  it("055 verify only reads or probes inside rolled-back transactions", () => {
    const sql = code("055_verify.sql");
    expect(sql).not.toMatch(/\bcommit\b|alter database/);
    const begins = (sql.match(/\bbegin;/g) ?? []).length;
    expect(begins).toBeGreaterThan(0);
    expect((sql.match(/\brollback;/g) ?? []).length).toBe(begins);
  });
});
