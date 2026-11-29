import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export const REFUND_GRANT_TYP = "pos_refund_grant";
export const REFUND_GRANT_SCOPE = "refund.execute";
export const REFUND_GRANT_TTL_SECONDS = 5 * 60;

export type RefundGrantPayload = {
  typ: typeof REFUND_GRANT_TYP;
  scope: typeof REFUND_GRANT_SCOPE;
  customerId: string;
  orgId: string;
  deviceId: string;
};

export type RefundGrantFailure = {
  ok: false;
  code:
    | "GRANT_MISSING"
    | "GRANT_INVALID"
    | "GRANT_EXPIRED"
    | "GRANT_WRONG_ORG"
    | "GRANT_WRONG_DEVICE"
    | "GRANT_INSUFFICIENT";
  message: string;
};

export function signRefundGrant(
  payload: Omit<RefundGrantPayload, "typ" | "scope">,
  ttlSeconds = REFUND_GRANT_TTL_SECONDS,
) {
  const body: RefundGrantPayload = {
    typ: REFUND_GRANT_TYP,
    scope: REFUND_GRANT_SCOPE,
    customerId: payload.customerId,
    orgId: payload.orgId,
    deviceId: payload.deviceId,
  };
  const token = jwt.sign(body, env.JWT_SECRET, { expiresIn: ttlSeconds });
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  return {
    token,
    expiresAt,
    expiresInSeconds: ttlSeconds,
    scope: REFUND_GRANT_SCOPE,
  };
}

export function verifyRefundGrant(token: unknown): {
  ok: true;
  payload: RefundGrantPayload;
} | RefundGrantFailure {
  if (typeof token !== "string" || !token.trim()) {
    return {
      ok: false,
      code: "GRANT_MISSING",
      message: "Refund authorization is required.",
    };
  }
  try {
    const decoded = jwt.verify(token.trim(), env.JWT_SECRET) as RefundGrantPayload & {
      exp?: number;
    };
    if (decoded?.typ !== REFUND_GRANT_TYP || decoded?.scope !== REFUND_GRANT_SCOPE) {
      return {
        ok: false,
        code: "GRANT_INVALID",
        message: "Refund authorization is invalid.",
      };
    }
    if (!decoded.customerId || !decoded.orgId || !decoded.deviceId) {
      return {
        ok: false,
        code: "GRANT_INVALID",
        message: "Refund authorization is incomplete.",
      };
    }
    return { ok: true, payload: decoded };
  } catch (err) {
    const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
    if (name === "TokenExpiredError") {
      return {
        ok: false,
        code: "GRANT_EXPIRED",
        message: "Refund authorization has expired.",
      };
    }
    return {
      ok: false,
      code: "GRANT_INVALID",
      message: "Refund authorization is invalid.",
    };
  }
}

export function assertRefundGrantMatchesDevice(
  grant: RefundGrantPayload,
  device: { orgId: string; deviceId: string },
): RefundGrantFailure | { ok: true } {
  if (grant.orgId !== device.orgId) {
    return {
      ok: false,
      code: "GRANT_WRONG_ORG",
      message: "Refund authorization does not match this organization.",
    };
  }
  if (grant.deviceId !== device.deviceId) {
    return {
      ok: false,
      code: "GRANT_WRONG_DEVICE",
      message: "Refund authorization does not match this POS device.",
    };
  }
  return { ok: true };
}

export function extractRefundGrantToken(input: {
  headers?: { authorization?: string };
}) {
  const header = String(input.headers?.authorization || "");
  if (header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }
  return "";
}
