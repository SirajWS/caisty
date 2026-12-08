// apps/cloud-api/src/lib/adminJwt.ts
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export type AdminRole = "superadmin" | "admin" | "support";

export interface AdminJwtPayload {
  adminUserId: string;
  email: string;
  role: AdminRole;
  /**
   * ADMIN.AUTH.SECURITY.1 — password-version fingerprint: keyed HMAC of the
   * current password hash. Never the hash itself. A password change or reset
   * changes the hash, so every earlier token stops matching immediately.
   */
  pwv: string;
}

const EXPIRES_IN = "7d";

/**
 * SECURITY.SECRETS.1b — platform-admin tokens are signed with their own secret so
 * a Portal/legacy token secret cannot mint admin tokens (and vice versa).
 * The fallback to JWT_SECRET remains only for local development and tests; a
 * configured ADMIN_JWT_SECRET equal to JWT_SECRET, or a missing one in production,
 * stops the API at startup.
 */
export function resolveAdminJwtSecret(
  adminSecret: string | undefined,
  jwtSecret: string,
  nodeEnv: string | undefined,
): string {
  const configured = adminSecret?.trim();
  if (configured) {
    if (configured === jwtSecret) {
      throw new Error("ADMIN_JWT_SECRET must differ from JWT_SECRET");
    }
    return configured;
  }
  if (nodeEnv === "production") {
    throw new Error("ADMIN_JWT_SECRET is required in production");
  }
  return jwtSecret;
}

const ADMIN_JWT_SECRET = resolveAdminJwtSecret(
  process.env.ADMIN_JWT_SECRET,
  env.JWT_SECRET,
  process.env.NODE_ENV,
);

const PWV_LENGTH = 32;

/** Keyed, truncated fingerprint of the stored password hash (base64url). */
export function adminPasswordFingerprint(passwordHash: string): string {
  return crypto
    .createHmac("sha256", ADMIN_JWT_SECRET)
    .update(`caisty-admin-pwv:v1:${passwordHash}`)
    .digest("base64url")
    .slice(0, PWV_LENGTH);
}

/** Timing-safe comparison of a token fingerprint against the stored hash. */
export function adminPasswordFingerprintMatches(
  pwv: string,
  passwordHash: string,
): boolean {
  if (typeof pwv !== "string" || typeof passwordHash !== "string") return false;
  const expected = Buffer.from(adminPasswordFingerprint(passwordHash), "utf8");
  const actual = Buffer.from(pwv, "utf8");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function isAdminJwtPayload(value: unknown): value is AdminJwtPayload {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  if (typeof v.adminUserId !== "string" || !v.adminUserId.trim()) return false;
  if (typeof v.email !== "string" || !v.email.trim()) return false;
  if (v.role !== "superadmin" && v.role !== "admin" && v.role !== "support") {
    return false;
  }
  // Legacy tokens without a password-version fingerprint are rejected.
  if (typeof v.pwv !== "string" || v.pwv.length !== PWV_LENGTH) return false;
  return true;
}

export function signAdminToken(payload: AdminJwtPayload): string {
  const { adminUserId, email, role, pwv } = payload;
  return jwt.sign({ adminUserId, email, role, pwv }, ADMIN_JWT_SECRET, {
    expiresIn: EXPIRES_IN,
  });
}

export function verifyAdminToken(token: string): AdminJwtPayload {
  const decoded = jwt.verify(token, ADMIN_JWT_SECRET) as Record<string, unknown>;
  // Reject typed non-admin tokens (e.g. POS employee session) even if secrets match.
  if (decoded && typeof decoded === "object" && "typ" in decoded && decoded.typ != null) {
    throw new Error("Invalid admin token type");
  }
  if (!isAdminJwtPayload(decoded)) {
    throw new Error("Invalid admin token payload");
  }
  return decoded;
}

