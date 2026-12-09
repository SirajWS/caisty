import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { assertDisposablePgTargets, DISPOSABLE_DB_QUERY } from "./pgTestTarget.js";

const live = {
  CAISTY_PG_INTEGRATION: "1",
  DATABASE_URL: "postgres://app@db-a:5432/caisty",
  FIXTURE_DATABASE_URL: "postgres://fixture@db-a:5432/caisty",
};

describe("DB.TEST.SAFETY.1 live PostgreSQL test target guard", () => {
  it("is a no-op without CAISTY_PG_INTEGRATION=1 (no connection)", async () => {
    const probe = vi.fn();
    await assertDisposablePgTargets({ DATABASE_URL: live.DATABASE_URL }, probe);
    expect(probe).not.toHaveBeenCalled();
  });

  it("passes only when every configured database is declared disposable", async () => {
    const probe = vi.fn(async () => ({ db: "caisty", disposable: true }));
    await expect(assertDisposablePgTargets(live, probe)).resolves.toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("refuses a database without the declaration (e.g. staging), whatever its hostname", async () => {
    const probe = vi.fn(async (url: string) => ({ db: "caisty", disposable: !url.includes("fixture") }));
    await expect(assertDisposablePgTargets(live, probe)).rejects.toThrow(
      /FIXTURE_DATABASE_URL database "caisty" is not declared disposable/,
    );
  });

  it("refuses when the database cannot be checked or no URL is configured", async () => {
    await expect(
      assertDisposablePgTargets(live, async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    ).rejects.toThrow(/DATABASE_URL could not be checked \(connect ECONNREFUSED\)/);
    await expect(assertDisposablePgTargets({ CAISTY_PG_INTEGRATION: "1" }, vi.fn())).rejects.toThrow(
      /requires DATABASE_URL/,
    );
  });

  it("reads only the database-level setting (a session or URL option cannot fake it)", () => {
    expect(DISPOSABLE_DB_QUERY).toContain("pg_db_role_setting");
    expect(DISPOSABLE_DB_QUERY).toContain("s.setrole = 0");
    expect(DISPOSABLE_DB_QUERY).not.toContain("current_setting");
  });

  it("is registered as a vitest setup file", () => {
    const config = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../../vitest.config.ts"),
      "utf8",
    );
    expect(config).toContain("src/db/__tests__/pgTestTarget.setup.ts");
  });
});
