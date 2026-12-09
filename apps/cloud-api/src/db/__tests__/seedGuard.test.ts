import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { assertSeedTargetDisposable } from "../seedGuard.js";

const env = { DATABASE_URL: "postgres://app@db:5432/caisty" };

describe("DB.TEST.SAFETY.1 seed guard", () => {
  it("allows the seed on a database declared disposable", async () => {
    const probe = vi.fn(async () => ({ db: "caisty_test", disposable: true }));
    await expect(assertSeedTargetDisposable(env, probe)).resolves.toBeUndefined();
    expect(probe).toHaveBeenCalledWith(env.DATABASE_URL);
  });

  it("refuses a non-disposable database with a clear error pointing to db:seed:admin", async () => {
    const probe = vi.fn(async () => ({ db: "caisty", disposable: false }));
    await expect(assertSeedTargetDisposable(env, probe)).rejects.toThrow(
      /SEED_GUARD.*not declared disposable.*db:seed:admin/s,
    );
  });

  it("refuses when the database cannot be checked or DATABASE_URL is missing", async () => {
    await expect(
      assertSeedTargetDisposable(env, async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    ).rejects.toThrow(/SEED_GUARD.*could not be checked/s);
    const probe = vi.fn();
    await expect(assertSeedTargetDisposable({}, probe)).rejects.toThrow(/SEED_GUARD/);
    expect(probe).not.toHaveBeenCalled();
  });

  it("seed.ts runs the guard before its first delete", () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "seed.ts"), "utf8");
    const guard = src.indexOf("assertSeedTargetDisposable(process.env");
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(src.indexOf("db.delete("));
  });
});
