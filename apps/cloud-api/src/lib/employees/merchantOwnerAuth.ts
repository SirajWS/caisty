/**
 * EMP.1b.3 — Verified merchant-owner authorization for employee management.
 *
 * Portal has no separate owner/staff role. The durable merchant-owner is the
 * active portal customer whose DB `customers.orgId` matches the JWT org.
 * JWT claims alone are insufficient — customer row is reloaded every check.
 */

import { eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { customers } from "../../db/schema/customers.js";
import { verifyPortalToken, type PortalJwtPayload } from "../portalJwt.js";

export type MerchantOwnerActor = {
  actorType: "merchant_owner";
  customerId: string;
  orgId: string;
  email: string | null;
};

export type MerchantOwnerAuthFailure = {
  ok: false;
  statusCode: 401 | 403;
  code:
    | "TOKEN_MISSING"
    | "TOKEN_INVALID"
    | "CUSTOMER_NOT_FOUND"
    | "ORG_MISMATCH"
    | "PORTAL_INACTIVE"
    | "ORG_MISSING";
  message: string;
};

export function extractBearerToken(authorization: unknown): string | null {
  const header = String(authorization || "");
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
}

export async function requireMerchantOwner(input: {
  authorization?: unknown;
  token?: string | null;
}): Promise<{ ok: true; actor: MerchantOwnerActor } | MerchantOwnerAuthFailure> {
  const raw =
    typeof input.token === "string" && input.token.trim()
      ? input.token.trim()
      : extractBearerToken(input.authorization);
  if (!raw) {
    return {
      ok: false,
      statusCode: 401,
      code: "TOKEN_MISSING",
      message: "Invalid or missing portal token",
    };
  }

  let payload: PortalJwtPayload;
  try {
    payload = verifyPortalToken(raw);
  } catch {
    return {
      ok: false,
      statusCode: 401,
      code: "TOKEN_INVALID",
      message: "Invalid or missing portal token",
    };
  }

  const [customer] = await db
    .select({
      id: customers.id,
      orgId: customers.orgId,
      portalStatus: customers.portalStatus,
      email: customers.email,
    })
    .from(customers)
    .where(eq(customers.id, payload.customerId))
    .limit(1);

  if (!customer) {
    return {
      ok: false,
      statusCode: 403,
      code: "CUSTOMER_NOT_FOUND",
      message: "Merchant account is not authorized.",
    };
  }

  const orgId = String(customer.orgId || "").trim();
  if (!orgId) {
    return {
      ok: false,
      statusCode: 403,
      code: "ORG_MISSING",
      message: "Merchant organization is missing.",
    };
  }

  if (orgId !== String(payload.orgId || "").trim()) {
    return {
      ok: false,
      statusCode: 403,
      code: "ORG_MISMATCH",
      message: "Merchant organization mismatch.",
    };
  }

  const portalStatus = String(customer.portalStatus || "")
    .trim()
    .toLowerCase();
  if (portalStatus !== "active") {
    return {
      ok: false,
      statusCode: 403,
      code: "PORTAL_INACTIVE",
      message: "Merchant account is not active.",
    };
  }

  return {
    ok: true,
    actor: {
      actorType: "merchant_owner",
      customerId: customer.id,
      orgId,
      email: customer.email ?? null,
    },
  };
}

/**
 * Pure policy helpers (unit-testable).
 * Employee ADMIN never implies platform admin or merchant-owner.
 */
export function employeeAdminIsMerchantOwner(): false {
  return false;
}

export function deviceAuthAllowsEmployeeManagement(): false {
  return false;
}

export function cashierSessionAllowsEmployeeManagement(): false {
  return false;
}

/** Sensitive ops that require merchant-owner even if employees.manage is held. */
export const MERCHANT_OWNER_REQUIRED_OPERATIONS = [
  "employee.create_admin",
  "employee.assign_admin_role",
  "employee.reset_admin_pin",
  "employee.bootstrap_first_admin",
] as const;

export type MerchantOwnerRequiredOperation =
  (typeof MERCHANT_OWNER_REQUIRED_OPERATIONS)[number];
