// apps/cloud-api/src/lib/portalJwt.ts
import jwt from "jsonwebtoken";
import { env } from "../config/env";

export interface PortalJwtPayload {
  customerId: string;
  orgId: string;
}

const EXPIRES_IN = "30d";

export function signPortalToken(payload: PortalJwtPayload): string {
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: EXPIRES_IN });
}

/**
 * Portal customer JWT only. Rejects typed tokens (employee session, refund/catalog grants).
 */
export function verifyPortalToken(token: string): PortalJwtPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET) as Record<string, unknown>;
  if (decoded && typeof decoded === "object" && "typ" in decoded && decoded.typ != null) {
    throw new Error("Invalid portal token type");
  }
  if (
    typeof decoded?.customerId !== "string" ||
    !decoded.customerId.trim() ||
    typeof decoded?.orgId !== "string" ||
    !decoded.orgId.trim()
  ) {
    throw new Error("Invalid portal token payload");
  }
  return {
    customerId: decoded.customerId,
    orgId: decoded.orgId,
  };
}
