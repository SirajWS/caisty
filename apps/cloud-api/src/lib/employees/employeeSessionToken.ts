/**
 * EMP.1b.2 — Employee session JWT with server-side revocation.
 *
 * Selected approach: typed JWT (`typ=pos_employee_session`) + DB session row.
 * Bearer binding: `token_hash = SHA-256(jwt)` stored server-side.
 *
 * Rejects silent interchange with portal / admin / refund / catalog tokens via `typ`.
 */

import { createHash, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";

import { env } from "../../config/env.js";

export const EMPLOYEE_SESSION_TYP = "pos_employee_session" as const;
export const EMPLOYEE_SESSION_AUD = "caisty-pos-employee" as const;
export const EMPLOYEE_SESSION_ISS = "caisty-cloud" as const;

export const EMPLOYEE_SESSION_TTL_SECONDS_DEFAULT = 12 * 60 * 60;
export const EMPLOYEE_SESSION_TTL_SECONDS_MAX = 24 * 60 * 60;

export function resolveEmployeeSessionTtlSeconds(
  envValue = process.env.EMPLOYEE_SESSION_TTL_SECONDS,
): number {
  const n = Number(envValue);
  if (Number.isFinite(n) && n >= 60 && n <= EMPLOYEE_SESSION_TTL_SECONDS_MAX) {
    return Math.trunc(n);
  }
  return EMPLOYEE_SESSION_TTL_SECONDS_DEFAULT;
}

export type EmployeeSessionJwtPayload = {
  typ: typeof EMPLOYEE_SESSION_TYP;
  sid: string;
  orgId: string;
  employeeId: string;
  deviceId: string;
};

export function hashEmployeeSessionBearer(token: string): string {
  return createHash("sha256").update(String(token), "utf8").digest("hex");
}

export function newEmployeeSessionId(): string {
  return randomUUID();
}

export function signEmployeeSessionToken(input: {
  sessionId: string;
  orgId: string;
  employeeId: string;
  deviceId: string;
  ttlSeconds?: number;
}): { token: string; expiresAt: Date; expiresInSeconds: number; tokenHash: string } {
  const ttl = input.ttlSeconds ?? resolveEmployeeSessionTtlSeconds();
  const payload: EmployeeSessionJwtPayload = {
    typ: EMPLOYEE_SESSION_TYP,
    sid: input.sessionId,
    orgId: input.orgId,
    employeeId: input.employeeId,
    deviceId: input.deviceId,
  };
  const token = jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: ttl,
    audience: EMPLOYEE_SESSION_AUD,
    issuer: EMPLOYEE_SESSION_ISS,
  });
  return {
    token,
    expiresAt: new Date(Date.now() + ttl * 1000),
    expiresInSeconds: ttl,
    tokenHash: hashEmployeeSessionBearer(token),
  };
}

export type EmployeeSessionTokenFailure = {
  ok: false;
  code:
    | "TOKEN_MISSING"
    | "TOKEN_INVALID"
    | "TOKEN_EXPIRED"
    | "TOKEN_WRONG_TYPE";
  message: string;
};

export function decodeEmployeeSessionToken(token: unknown):
  | { ok: true; payload: EmployeeSessionJwtPayload; token: string }
  | EmployeeSessionTokenFailure {
  if (typeof token !== "string" || !token.trim()) {
    return {
      ok: false,
      code: "TOKEN_MISSING",
      message: "Employee session is required.",
    };
  }
  const raw = token.trim();
  try {
    const decoded = jwt.verify(raw, env.JWT_SECRET, {
      audience: EMPLOYEE_SESSION_AUD,
      issuer: EMPLOYEE_SESSION_ISS,
    }) as EmployeeSessionJwtPayload;
    if (decoded?.typ !== EMPLOYEE_SESSION_TYP) {
      return {
        ok: false,
        code: "TOKEN_WRONG_TYPE",
        message: "Employee session is invalid.",
      };
    }
    if (
      !decoded.sid ||
      !decoded.orgId ||
      !decoded.employeeId ||
      !decoded.deviceId
    ) {
      return {
        ok: false,
        code: "TOKEN_INVALID",
        message: "Employee session is incomplete.",
      };
    }
    return { ok: true, payload: decoded, token: raw };
  } catch (err) {
    const name =
      err && typeof err === "object" && "name" in err ? String(err.name) : "";
    if (name === "TokenExpiredError") {
      return {
        ok: false,
        code: "TOKEN_EXPIRED",
        message: "Employee session has expired.",
      };
    }
    return {
      ok: false,
      code: "TOKEN_INVALID",
      message: "Employee session is invalid.",
    };
  }
}

/**
 * AUDIT.LOGIN.1 — verifies the signature, audience, issuer and type of an
 * employee session token that has already expired, so its session can be
 * audited once. Never grants access; returns null for anything else.
 */
export function decodeExpiredEmployeeSessionToken(
  token: unknown,
  now: number = Date.now(),
): EmployeeSessionJwtPayload | null {
  if (typeof token !== "string" || !token.trim()) return null;
  try {
    const decoded = jwt.verify(token.trim(), env.JWT_SECRET, {
      audience: EMPLOYEE_SESSION_AUD,
      issuer: EMPLOYEE_SESSION_ISS,
      ignoreExpiration: true,
    }) as EmployeeSessionJwtPayload & { exp?: number };
    if (decoded?.typ !== EMPLOYEE_SESSION_TYP) return null;
    if (!decoded.sid || !decoded.orgId || !decoded.employeeId || !decoded.deviceId) return null;
    if (typeof decoded.exp !== "number" || decoded.exp * 1000 > now) return null;
    return decoded;
  } catch {
    return null;
  }
}
