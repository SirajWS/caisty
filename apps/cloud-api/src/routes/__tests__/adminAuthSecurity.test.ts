// ADMIN.AUTH.SECURITY.1 — focused regression tests: session revocation via
// password fingerprint, legacy-token rejection, no reset-link exposure,
// single-use/expiring reset tokens, 12-character minimum, rate limiting and
// enumeration-safe responses.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Writable } from "node:stream";

import Fastify from "fastify";
import jwt from "jsonwebtoken";
import { drizzle } from "drizzle-orm/postgres-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadActiveAdminUser: vi.fn(),
}));

vi.mock("../../lib/adminUsersLookup.js", () => ({
  loadActiveAdminUser: mocks.loadActiveAdminUser,
}));

import { env } from "../../config/env.js";
import {
  adminPasswordFingerprint,
  adminPasswordFingerprintMatches,
  signAdminToken,
  verifyAdminToken,
} from "../../lib/adminJwt.js";
import { createSlidingWindowLimiter } from "../../lib/adminAuthRateLimit.js";
import { hashPassword } from "../../lib/passwords.js";
import { registerCloudApiAuthHook } from "../../lib/registerCloudApiAuthHook.js";
import { authenticateBearer } from "../../lib/requestAuth.js";
import {
  claimResetTokenQuery,
  hashResetToken,
  registerAdminAuthRoutes,
  type AdminAuthStore,
} from "../admin-auth.js";

const ADMIN_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const EMAIL = "siraj@caisty.com";
const HASH_A = "$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B = "$2a$10$bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function adminRow(passwordHash: string, isActive = true) {
  return {
    id: ADMIN_ID,
    email: EMAIL,
    name: "Siraj",
    passwordHash,
    role: "superadmin" as const,
    isActive,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function tokenFor(passwordHash: string) {
  return signAdminToken({
    adminUserId: ADMIN_ID,
    email: EMAIL,
    role: "superadmin",
    pwv: adminPasswordFingerprint(passwordHash),
  });
}

function legacyToken() {
  return jwt.sign(
    { adminUserId: ADMIN_ID, email: EMAIL, role: "superadmin" },
    process.env.ADMIN_JWT_SECRET || env.JWT_SECRET,
    { expiresIn: "7d" },
  );
}

describe("password-version fingerprint in admin tokens", () => {
  it("carries a keyed fingerprint, never the password hash", () => {
    const decoded = jwt.decode(tokenFor(HASH_A)) as Record<string, unknown>;
    expect(typeof decoded.pwv).toBe("string");
    expect(decoded.pwv).not.toBe(HASH_A);
    expect(JSON.stringify(decoded)).not.toContain("$2a$");
    expect(Object.keys(decoded)).not.toContain("passwordHash");
  });

  it("changes when the password hash changes and compares safely", () => {
    const pwv = adminPasswordFingerprint(HASH_A);
    expect(adminPasswordFingerprintMatches(pwv, HASH_A)).toBe(true);
    expect(adminPasswordFingerprintMatches(pwv, HASH_B)).toBe(false);
    expect(adminPasswordFingerprintMatches(pwv.slice(1), HASH_A)).toBe(false);
    expect(adminPasswordFingerprintMatches("", HASH_A)).toBe(false);
  });

  it("rejects legacy admin tokens without a fingerprint", () => {
    const token = legacyToken();
    expect(() => verifyAdminToken(token)).toThrow();
    expect(() => authenticateBearer(token)).toThrow();
  });
});

describe("global auth hook revokes admin sessions", () => {
  let currentHash = HASH_A;
  let active = true;

  async function buildApp() {
    const app = Fastify({ logger: false });
    await registerCloudApiAuthHook(app);
    app.get("/admin/session-probe", async () => ({ ok: true }));
    app.get("/customers-probe", async (request) => ({
      role: (request as { user?: { role?: string } }).user?.role,
    }));
    return app;
  }

  beforeEach(() => {
    currentHash = HASH_A;
    active = true;
    mocks.loadActiveAdminUser.mockReset();
    mocks.loadActiveAdminUser.mockImplementation(async (id: string) =>
      id === ADMIN_ID && active ? adminRow(currentHash) : null,
    );
  });

  it("accepts a token whose fingerprint matches the current password", async () => {
    const app = await buildApp();
    const token = tokenFor(HASH_A);
    for (const url of ["/admin/session-probe", "/customers-probe"]) {
      const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode).toBe(200);
    }
    await app.close();
  });

  it("rejects every earlier token immediately after a password change", async () => {
    const app = await buildApp();
    const token = tokenFor(HASH_A);
    currentHash = HASH_B;
    for (const url of ["/admin/session-probe", "/customers-probe"]) {
      const res = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode).toBe(401);
    }
    const fresh = await app.inject({
      url: "/customers-probe",
      headers: { authorization: `Bearer ${tokenFor(HASH_B)}` },
    });
    expect(fresh.statusCode).toBe(200);
    await app.close();
  });

  it("rejects legacy tokens and tokens of deactivated accounts", async () => {
    const app = await buildApp();
    const legacy = await app.inject({
      url: "/customers-probe",
      headers: { authorization: `Bearer ${legacyToken()}` },
    });
    expect(legacy.statusCode).toBe(401);

    active = false;
    const inactive = await app.inject({
      url: "/customers-probe",
      headers: { authorization: `Bearer ${tokenFor(HASH_A)}` },
    });
    expect(inactive.statusCode).toBe(401);
    await app.close();
  });
});

type ResetRow = { adminUserId: string; usedAt: Date | null; expiresAt: Date };

function createFakeStore(admin: ReturnType<typeof adminRow> | null) {
  const resets = new Map<string, ResetRow>();
  const store: AdminAuthStore & { resets: Map<string, ResetRow>; passwordHash?: string } = {
    resets,
    async findAdminByEmail(email) {
      return admin && admin.email === email ? admin : null;
    },
    async issueResetToken(adminUserId, tokenHash, expiresAt) {
      for (const row of resets.values()) {
        if (row.adminUserId === adminUserId && !row.usedAt) row.usedAt = new Date();
      }
      resets.set(tokenHash, { adminUserId, usedAt: null, expiresAt });
    },
    async replacePasswordHash(adminUserId, expectedHash, newHash) {
      if (!admin || admin.id !== adminUserId || admin.passwordHash !== expectedHash) return false;
      admin.passwordHash = newHash;
      store.passwordHash = newHash;
      return true;
    },
    async redeemResetToken(tokenHash, passwordHash) {
      const row = resets.get(tokenHash);
      if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now()) return null;
      row.usedAt = new Date();
      store.passwordHash = passwordHash;
      return row.adminUserId;
    },
  };
  return store;
}

async function buildAuthApp(
  store: AdminAuthStore,
  opts: {
    emailLimit?: number;
    ipLimit?: number;
    changeLimit?: number;
    loginIpLimit?: number;
    loginFailureLimit?: number;
    resolveSession?: Parameters<typeof registerAdminAuthRoutes>[1] extends infer D
      ? D extends { resolveSession?: infer R } ? R : never
      : never;
  } = {},
) {
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logs.push(String(chunk));
      cb();
    },
  });
  const sent: Array<{ to: string; link: string }> = [];
  const app = Fastify({ logger: { level: "debug", stream } });
  await registerAdminAuthRoutes(app, {
    store,
    sendResetEmail: async (to, link) => {
      sent.push({ to, link });
    },
    resolveSession: opts.resolveSession ?? (async () => null),
    changeFailureLimiter: createSlidingWindowLimiter(opts.changeLimit ?? 5, 60_000),
    ipLimiter: createSlidingWindowLimiter(opts.ipLimit ?? 100, 60_000),
    emailLimiter: createSlidingWindowLimiter(opts.emailLimit ?? 100, 60_000),
    loginIpLimiter: createSlidingWindowLimiter(opts.loginIpLimit ?? 100, 60_000),
    loginFailureLimiter: createSlidingWindowLimiter(opts.loginFailureLimit ?? 5, 60_000),
  });
  return { app, logs, sent };
}

function tokenFromLink(link: string) {
  return new URL(link).searchParams.get("token") ?? "";
}

describe("forgot-password: no link exposure, no enumeration, rate limited", () => {
  it("returns identical bodies for existing and unknown accounts, without the link", async () => {
    const { app, logs, sent } = await buildAuthApp(createFakeStore(adminRow(HASH_A)));
    const known = await app.inject({
      method: "POST",
      url: "/admin/auth/forgot-password",
      payload: { email: EMAIL },
    });
    const unknown = await app.inject({
      method: "POST",
      url: "/admin/auth/forgot-password",
      payload: { email: "nobody@caisty.com" },
    });
    expect(known.statusCode).toBe(200);
    expect(unknown.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());
    expect(known.json()).not.toHaveProperty("resetLink");

    await new Promise((r) => setImmediate(r));
    expect(sent).toHaveLength(1);
    const token = tokenFromLink(sent[0].link);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(known.body).not.toContain(token);
    const allLogs = logs.join("\n");
    expect(allLogs).not.toContain(token);
    expect(allLogs).not.toContain("reset-password?token");
    await app.close();
  });

  it("limits requests per e-mail the same way for existing and unknown accounts", async () => {
    const { app } = await buildAuthApp(createFakeStore(adminRow(HASH_A)), { emailLimit: 2 });
    for (const email of [EMAIL, "nobody@caisty.com"]) {
      const codes: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await app.inject({
          method: "POST",
          url: "/admin/auth/forgot-password",
          payload: { email },
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([200, 200, 429]);
    }
    await app.close();
  });

  it("limits requests per client IP across e-mails", async () => {
    const { app } = await buildAuthApp(createFakeStore(null), { ipLimit: 2 });
    const codes: number[] = [];
    for (const email of ["a@x.test", "b@x.test", "c@x.test"]) {
      const res = await app.inject({
        method: "POST",
        url: "/admin/auth/forgot-password",
        payload: { email },
      });
      codes.push(res.statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
    await app.close();
  });
});

describe("reset-password: single use, expiry, 12-character minimum", () => {
  async function issue(store: ReturnType<typeof createFakeStore>) {
    const ctx = await buildAuthApp(store);
    await ctx.app.inject({
      method: "POST",
      url: "/admin/auth/forgot-password",
      payload: { email: EMAIL },
    });
    await new Promise((r) => setImmediate(r));
    return { ...ctx, token: tokenFromLink(ctx.sent[0].link) };
  }

  function reset(app: Awaited<ReturnType<typeof buildAuthApp>>["app"], token: string, pw: string) {
    return app.inject({
      method: "POST",
      url: "/admin/auth/reset-password",
      payload: { token, newPassword: pw },
    });
  }

  it("rejects passwords shorter than 12 characters without consuming the token", async () => {
    const store = createFakeStore(adminRow(HASH_A));
    const { app, token } = await issue(store);
    const short = await reset(app, token, "elevenchars");
    expect(short.statusCode).toBe(400);
    expect(store.resets.get(hashResetToken(token))?.usedAt).toBeNull();
    const ok = await reset(app, token, "twelve-chars");
    expect(ok.statusCode).toBe(200);
    await app.close();
  });

  it("accepts a token once and rejects any reuse", async () => {
    const store = createFakeStore(adminRow(HASH_A));
    const { app, token, logs } = await issue(store);
    const first = await reset(app, token, "a-long-new-password");
    const second = await reset(app, token, "another-long-password");
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(400);
    expect(store.passwordHash).toBeTruthy();
    expect(logs.join("\n")).not.toContain(token);
    await app.close();
  });

  it("rejects expired tokens and tokens superseded by a newer request", async () => {
    const store = createFakeStore(adminRow(HASH_A));
    const { app, token } = await issue(store);
    store.resets.get(hashResetToken(token))!.expiresAt = new Date(Date.now() - 1000);
    expect((await reset(app, token, "a-long-new-password")).statusCode).toBe(400);

    const again = await issue(store);
    await again.app.inject({
      method: "POST",
      url: "/admin/auth/forgot-password",
      payload: { email: EMAIL },
    });
    await new Promise((r) => setImmediate(r));
    const newest = tokenFromLink(again.sent[1].link);
    expect((await reset(again.app, again.token, "a-long-new-password")).statusCode).toBe(400);
    expect((await reset(again.app, newest, "a-long-new-password")).statusCode).toBe(200);
    await app.close();
    await again.app.close();
  });

  it("claims the token in one conditional UPDATE (unused and unexpired only)", () => {
    const query = claimResetTokenQuery(
      // Query builder only: a stub client, no connection is ever opened.
      drizzle({ options: { parsers: {}, serializers: {} } } as never),
      "f".repeat(64),
    ).toSQL();
    const text = query.sql.toLowerCase();
    expect(text.startsWith("update \"admin_password_resets\"")).toBe(true);
    expect(text).toContain("\"used_at\" is null");
    expect(text).toContain("\"expires_at\" > now()");
    expect(text).toContain("returning");
  });
});

describe("/admin/auth/me uses the current session check", () => {
  it("rejects a valid-signature token when the session is revoked", async () => {
    const { app } = await buildAuthApp(createFakeStore(adminRow(HASH_A)));
    const res = await app.inject({
      url: "/admin/auth/me",
      headers: { authorization: `Bearer ${tokenFor(HASH_A)}` },
    });
    expect(res.statusCode).toBe(401);
    await app.close();
  });
});

describe("CORE-38 admin login: rate limit and lockout", () => {
  const PASSWORD = "correct-password-123";
  const login = (app: Awaited<ReturnType<typeof buildAuthApp>>["app"], email: string, password: string) =>
    app.inject({ method: "POST", url: "/admin/auth/login", payload: { email, password } });

  it("locks an account after 5 failed sign-ins, even with the right password, without revealing the account", async () => {
    const { app } = await buildAuthApp(createFakeStore(adminRow(await hashPassword(PASSWORD))));
    for (let i = 0; i < 5; i++) {
      expect((await login(app, EMAIL, "wrong-password-000")).statusCode).toBe(401);
    }
    const locked = await login(app, EMAIL, PASSWORD);
    expect(locked.statusCode).toBe(429);
    expect(locked.headers["retry-after"]).toBe("900");
    expect(locked.json()).not.toHaveProperty("token");
    // unknown accounts are throttled the same way (no enumeration)
    for (let i = 0; i < 5; i++) await login(app, "nobody@caisty.com", "x-password-000");
    expect((await login(app, "nobody@caisty.com", "x-password-000")).statusCode).toBe(429);
  });

  it("a successful sign-in clears earlier failures", async () => {
    const { app } = await buildAuthApp(createFakeStore(adminRow(await hashPassword(PASSWORD))));
    for (let i = 0; i < 4; i++) await login(app, EMAIL, "wrong-password-000");
    expect((await login(app, EMAIL, PASSWORD)).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) {
      expect((await login(app, EMAIL, "wrong-password-000")).statusCode).toBe(401);
    }
  });

  it("limits sign-in attempts per client IP across accounts", async () => {
    const { app } = await buildAuthApp(createFakeStore(adminRow(await hashPassword(PASSWORD))), {
      loginIpLimit: 3,
    });
    await login(app, "a@caisty.com", "x-password-000");
    await login(app, "b@caisty.com", "x-password-000");
    await login(app, "c@caisty.com", "x-password-000");
    expect((await login(app, EMAIL, PASSWORD)).statusCode).toBe(429);
  });
});

describe("change-password: authenticated, verified, rate limited, revokes sessions", () => {
  const OLD = "old-password-123";
  const NEW = "brand-new-password-456";

  async function setup(changeLimit = 5) {
    const row = adminRow(await hashPassword(OLD));
    const oldHash = row.passwordHash;
    const store = createFakeStore(row);
    const ctx = await buildAuthApp(store, {
      changeLimit,
      resolveSession: async (p) =>
        p.adminUserId === row.id && adminPasswordFingerprintMatches(p.pwv, row.passwordHash)
          ? row
          : null,
    });
    const token = tokenFor(oldHash);
    const change = (currentPassword: string, newPassword: string, bearer = token) =>
      ctx.app.inject({
        method: "POST",
        url: "/admin/auth/change-password",
        headers: { authorization: `Bearer ${bearer}` },
        payload: { currentPassword, newPassword },
      });
    return { ...ctx, row, oldHash, store, token, change };
  }

  it("requires a current, unrevoked admin session", async () => {
    const { app, change } = await setup();
    const anon = await app.inject({
      method: "POST",
      url: "/admin/auth/change-password",
      payload: { currentPassword: OLD, newPassword: NEW },
    });
    expect(anon.statusCode).toBe(401);
    expect((await change(OLD, NEW, legacyToken())).statusCode).toBe(401);
    expect((await change(OLD, NEW, tokenFor(HASH_B))).statusCode).toBe(401);
    await app.close();
  });

  it("enforces 12–128 characters and a different new password", async () => {
    const { app, change, store } = await setup();
    expect((await change(OLD, "elevenchars")).statusCode).toBe(400);
    expect((await change(OLD, "x".repeat(129))).statusCode).toBe(400);
    expect((await change(OLD, OLD)).statusCode).toBe(400);
    expect(store.passwordHash).toBeUndefined();
    await app.close();
  });

  it("rejects a wrong current password without ending the session, then rate-limits", async () => {
    const { app, change, store } = await setup(3);
    for (let i = 0; i < 3; i += 1) {
      expect((await change("wrong-password-xyz", NEW)).statusCode).toBe(400);
    }
    // Blocked even with the correct password while the limit is active.
    expect((await change(OLD, NEW)).statusCode).toBe(429);
    expect(store.passwordHash).toBeUndefined();
    await app.close();
  });

  it("changes the password, revokes the old token and leaks nothing", async () => {
    const { app, change, store, oldHash, token, logs, row } = await setup();
    const res = await change(OLD, NEW);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, reauthenticate: true });
    expect(store.passwordHash).toBeTruthy();
    expect(store.passwordHash).not.toBe(oldHash);
    expect(row.role).toBe("superadmin");

    // Old session is gone: the same token no longer passes the session check.
    expect((await change(NEW, "yet-another-password-789", token)).statusCode).toBe(401);
    const me = await app.inject({ url: "/admin/auth/me", headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode).toBe(401);

    const out = res.body + logs.join("\n");
    for (const secret of [OLD, NEW, oldHash, store.passwordHash!]) {
      expect(out).not.toContain(secret);
    }
    await app.close();
  });
});

describe("Admin UI does not expose reset links and enforces 12 characters", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const pages = path.resolve(here, "../../../../cloud-admin/src/pages");

  it("ForgotPasswordPage never renders or logs a reset link", () => {
    const src = readFileSync(path.join(pages, "ForgotPasswordPage.tsx"), "utf8");
    expect(src).not.toContain("resetLink");
    expect(src).not.toMatch(/console\.(log|info|debug)/);
  });

  it("AccountPage requires current password, 12–128 chars and confirmation", () => {
    const src = readFileSync(path.join(pages, "AccountPage.tsx"), "utf8");
    expect(src).toContain("export const MIN_PASSWORD_LENGTH = 12;");
    expect(src).toContain("export const MAX_PASSWORD_LENGTH = 128;");
    expect(src).toContain("/admin/auth/change-password");
    expect(src).toContain("newPassword !== confirmation");
    expect(src).toContain('endAdminSession("password-changed")');
    expect(src).not.toMatch(/console\./);
  });

  it("API client ends the session and redirects to login on 401", () => {
    const src = readFileSync(path.resolve(pages, "../lib/api.ts"), "utf8");
    expect(src).toMatch(/res\.status === 401\) \{\s*if \(token && !path\.startsWith\("\/admin\/auth\/login"\)\) \{\s*endAdminSession\(\);/);
    expect(src).toContain("window.location.replace(`/login?session=${reason}`)");
  });

  it("ResetPasswordPage requires at least 12 characters", () => {
    const src = readFileSync(path.join(pages, "ResetPasswordPage.tsx"), "utf8");
    expect(src).toContain("const MIN_PASSWORD_LENGTH = 12;");
    expect(src).not.toMatch(/minLength=\{6\}|length < 6/);
  });
});
