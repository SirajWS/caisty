import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export const CATALOG_GRANT_TYP = "pos_catalog_grant";
export const CATALOG_GRANT_SCOPE = "catalog.write";
export const CATALOG_GRANT_TTL_SECONDS = 15 * 60;

export type CatalogGrantPayload = {
  typ: typeof CATALOG_GRANT_TYP;
  scope: typeof CATALOG_GRANT_SCOPE;
  customerId: string;
  orgId: string;
  deviceId: string;
};

export type CatalogGrantFailure = {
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

export function signCatalogGrant(
  payload: Omit<CatalogGrantPayload, "typ" | "scope">,
  ttlSeconds = CATALOG_GRANT_TTL_SECONDS,
) {
  const body: CatalogGrantPayload = {
    typ: CATALOG_GRANT_TYP,
    scope: CATALOG_GRANT_SCOPE,
    customerId: payload.customerId,
    orgId: payload.orgId,
    deviceId: payload.deviceId,
  };
  const token = jwt.sign(body, env.JWT_SECRET, { expiresIn: ttlSeconds });
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  return { token, expiresAt, expiresInSeconds: ttlSeconds, scope: CATALOG_GRANT_SCOPE };
}

export function verifyCatalogGrant(token: unknown): {
  ok: true;
  payload: CatalogGrantPayload;
} | CatalogGrantFailure {
  if (typeof token !== "string" || !token.trim()) {
    return {
      ok: false,
      code: "GRANT_MISSING",
      message: "Catalog management authorization is required.",
    };
  }
  try {
    const decoded = jwt.verify(token.trim(), env.JWT_SECRET) as CatalogGrantPayload & {
      exp?: number;
    };
    if (decoded?.typ !== CATALOG_GRANT_TYP || decoded?.scope !== CATALOG_GRANT_SCOPE) {
      return {
        ok: false,
        code: "GRANT_INVALID",
        message: "Catalog management authorization is invalid.",
      };
    }
    if (!decoded.customerId || !decoded.orgId || !decoded.deviceId) {
      return {
        ok: false,
        code: "GRANT_INVALID",
        message: "Catalog management authorization is incomplete.",
      };
    }
    return { ok: true, payload: decoded };
  } catch (err) {
    const name = err && typeof err === "object" && "name" in err ? String(err.name) : "";
    if (name === "TokenExpiredError") {
      return {
        ok: false,
        code: "GRANT_EXPIRED",
        message: "Catalog management authorization has expired.",
      };
    }
    return {
      ok: false,
      code: "GRANT_INVALID",
      message: "Catalog management authorization is invalid.",
    };
  }
}

export function assertCatalogGrantMatchesDevice(
  grant: CatalogGrantPayload,
  device: { orgId: string; deviceId: string },
): CatalogGrantFailure | { ok: true } {
  if (grant.orgId !== device.orgId) {
    return {
      ok: false,
      code: "GRANT_WRONG_ORG",
      message: "Catalog authorization does not match this organization.",
    };
  }
  if (grant.deviceId !== device.deviceId) {
    return {
      ok: false,
      code: "GRANT_WRONG_DEVICE",
      message: "Catalog authorization does not match this POS device.",
    };
  }
  return { ok: true };
}

export function extractCatalogGrantToken(input: {
  headers?: { authorization?: string };
}) {
  const header = String(input.headers?.authorization || "");
  if (header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }
  return "";
}
