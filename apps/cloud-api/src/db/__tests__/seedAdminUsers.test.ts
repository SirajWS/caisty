import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_SEED_PASSWORD_FILE_ENV,
  AdminSeedError,
  SEED_ADMIN_ACCOUNTS,
  describeSeedError,
  readSeedPassword,
  resolvePasswordFile,
  seedAdminUsers,
  type AdminSeedStore,
} from "../seedAdminUsersCore.js";

// Synthetic test value only (not a real credential).
const SECRET = "synthetic-Seed-Value-4821";
const fakeHash = async (plain: string) => `hashed(${plain.length})`;

function memoryStore(existing: string[] = []) {
  const users = new Map<string, { id: string; role: string; passwordHash: string }>();
  existing.forEach((email, i) => users.set(email, { id: `old-${i}`, role: "original", passwordHash: "original-hash" }));
  const permissions = new Map<string, unknown>();
  const store: AdminSeedStore = {
    insertAdminIfMissing: vi.fn(async (input) => {
      if (users.has(input.email)) return null;
      const id = `new-${users.size}`;
      users.set(input.email, { id, role: input.role, passwordHash: input.passwordHash });
      return id;
    }),
    insertPermissionsIfMissing: vi.fn(async (id, p) => {
      if (!permissions.has(id)) permissions.set(id, p);
    }),
  };
  return { store, users, permissions };
}

describe("SEED.ADMIN.PASSWORD.1 admin seed", () => {
  it("never writes the password (or its hash) to the log", async () => {
    const { store } = memoryStore();
    const lines: string[] = [];
    await seedAdminUsers({ store, password: SECRET, hashPassword: fakeHash, log: (l) => lines.push(l) });
    const out = lines.join("\n");
    expect(out).not.toContain(SECRET);
    expect(out).not.toContain("hashed(");
    expect(out).toContain("3 created");
  });

  it("preserves existing accounts: password, role and permissions untouched", async () => {
    const { store, users, permissions } = memoryStore(["siraj@caisty.com", "admin@caisty.com"]);
    const res = await seedAdminUsers({ store, password: SECRET, hashPassword: fakeHash, log: () => {} });
    expect(res).toEqual({ created: ["support@caisty.com"], preserved: ["siraj@caisty.com", "admin@caisty.com"] });
    expect(users.get("siraj@caisty.com")).toEqual({ id: "old-0", role: "original", passwordHash: "original-hash" });
    expect(users.get("admin@caisty.com")?.passwordHash).toBe("original-hash");
    expect([...permissions.keys()]).toEqual([users.get("support@caisty.com")?.id]);
  });

  it("re-running is a no-op", async () => {
    const { store, users } = memoryStore(SEED_ADMIN_ACCOUNTS.map((a) => a.email));
    const res = await seedAdminUsers({ store, password: SECRET, hashPassword: fakeHash, log: () => {} });
    expect(res.created).toEqual([]);
    expect([...users.values()].every((u) => u.passwordHash === "original-hash")).toBe(true);
    expect(store.insertPermissionsIfMissing).not.toHaveBeenCalled();
  });

  it("takes the password only from a file; refuses it on the command line", () => {
    expect(resolvePasswordFile(["--password-file", "/run/secrets/x"], {})).toBe("/run/secrets/x");
    expect(resolvePasswordFile(["--password-file=/tmp/p"], {})).toBe("/tmp/p");
    expect(resolvePasswordFile([], { [ADMIN_SEED_PASSWORD_FILE_ENV]: "/env/p" })).toBe("/env/p");
    expect(() => resolvePasswordFile([`--password=${SECRET}`], {})).toThrow(/not accepted on the command line/);
    expect(() => resolvePasswordFile(["--password", SECRET], {})).toThrow(AdminSeedError);
    expect(() => resolvePasswordFile([], {})).toThrow(/password_file_required|No initial password file/);
  });

  it("validates the file without echoing its content", async () => {
    expect(await readSeedPassword("p", async () => `  ${SECRET}  \r\nignored`)).toBe(SECRET);
    const short = "short-1";
    const err = await readSeedPassword("p", async () => short).catch((e) => e);
    expect(err).toBeInstanceOf(AdminSeedError);
    expect(String(err.message)).not.toContain(short);
    const missing = await readSeedPassword("p", async () => {
      throw new Error(`ENOENT ${SECRET}`);
    }).catch((e) => e);
    expect(missing.code).toBe("password_file_unreadable");
    expect(String(missing.message)).not.toContain(SECRET);
  });

  it("error output never includes driver messages (which may echo query parameters)", () => {
    const dbErr = Object.assign(new Error(`Failed query: insert ... params: ${SECRET}`), { code: "23505" });
    expect(describeSeedError(dbErr)).toBe("Error (23505)");
    expect(describeSeedError(new AdminSeedError("password_too_short", "too short"))).toBe("password_too_short: too short");
  });

  it("the seed sources contain no password literal and no password output", () => {
    const dir = fileURLToPath(new URL("..", import.meta.url));
    for (const file of ["seedAdminUsers.ts", "seedAdminUsersCore.ts"]) {
      const src = readFileSync(`${dir}${file}`, "utf8");
      expect(src).not.toMatch(/CaistyAdmin/);
      expect(src).not.toMatch(/initialPassword|console\.(log|error)\([^)]*password\b/i);
      expect(src).not.toMatch(/onConflictDoUpdate/);
    }
  });
});
