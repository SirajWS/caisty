/**
 * EMP.1b.3 — Verified merchant-owner authorization for employee management.
 *
 * EMP.OWNER.1: the merchant-owner is the active portal customer whose DB
 * `customers.orgId` matches the JWT org AND who is the org's recorded owner
 * (`organization_owners`). Other customers of the same org are not owners.
 * JWT claims alone are insufficient — rows are reloaded on every check.
 */

import { eq } from "drizzle-orm";

import { db } from "../../db/client.js";
import { customers } from "../../db/schema/customers.js";
import { verifyPortalToken, type PortalJwtPayload } from "../portalJwt.js";
import {
  dbOrganizationOwnerStore,
  resolveOrganizationOwnership,
  type OrganizationOwnerStore,
} from "./organizationOwnership.js";

export type MerchantOwnerActor = {
  actorType: "merchant_owner";
  customerId: string;
  orgId: string;
  email: string | null;
  /** EMP.OWNER.1: always "organization_owner" for an authorized actor. */
  ownership: "organization_owner";
};

export type MerchantOwnerAuthFailure = {
  ok: false;
  statusCode: 401 | 403 | 503;
  code:
    | "TOKEN_MISSING"
    | "TOKEN_INVALID"
    | "CUSTOMER_NOT_FOUND"
    | "ORG_MISMATCH"
    | "PORTAL_INACTIVE"
    | "ORG_MISSING"
    | "NOT_ORG_OWNER"
    | "OWNER_UNASSIGNED"
    | "OWNERSHIP_UNAVAILABLE";
  message: string;
};

export function extractBearerToken(authorization: unknown): string | null {
  const header = String(authorization || "");
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
}

type OwnerCustomerRecord = {
  id: string;
  orgId: string | null;
  portalStatus: string | null;
  email: string | null;
};

export type MerchantOwnerAuthDeps = {
  verifyToken: (raw: string) => PortalJwtPayload;
  loadCustomer: (customerId: string) => Promise<OwnerCustomerRecord | null>;
  ownerStore: OrganizationOwnerStore;
};

async function loadCustomerFromDb(customerId: string): Promise<OwnerCustomerRecord | null> {
  const [customer] = await db
    .select({
      id: customers.id,
      orgId: customers.orgId,
      portalStatus: customers.portalStatus,
      email: customers.email,
    })
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1);
  return customer ?? null;
}

const defaultDeps: MerchantOwnerAuthDeps = {
  verifyToken: verifyPortalToken,
  loadCustomer: loadCustomerFromDb,
  ownerStore: dbOrganizationOwnerStore,
};

export async function requireMerchantOwner(
  input: {
    authorization?: unknown;
    token?: string | null;
  },
  deps: MerchantOwnerAuthDeps = defaultDeps,
): Promise<{ ok: true; actor: MerchantOwnerActor } | MerchantOwnerAuthFailure> {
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
    payload = deps.verifyToken(raw);
  } catch {
    return {
      ok: false,
      statusCode: 401,
      code: "TOKEN_INVALID",
      message: "Invalid or missing portal token",
    };
  }

  const customer = payload?.customerId
    ? await deps.loadCustomer(String(payload.customerId))
    : null;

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

  // EMP.OWNER.1: org membership is not ownership. Fail closed on store errors.
  let ownership;
  try {
    ownership = await resolveOrganizationOwnership(
      { customerId: customer.id, orgId },
      deps.ownerStore,
    );
  } catch {
    return {
      ok: false,
      statusCode: 503,
      code: "OWNERSHIP_UNAVAILABLE",
      message: "Merchant ownership cannot be verified right now.",
    };
  }
  if (!ownership.owner) {
    return {
      ok: false,
      statusCode: 403,
      code: ownership.code,
      message:
        ownership.code === "NOT_ORG_OWNER"
          ? "Only the organization owner can perform this action."
          : "This organization has no verified owner yet.",
    };
  }

  return {
    ok: true,
    actor: {
      actorType: "merchant_owner",
      customerId: customer.id,
      orgId,
      email: customer.email ?? null,
      ownership: "organization_owner",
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

/** EMP.OWNER.1: being a customer of the org does not make one its owner. */
export function orgMembershipImpliesOwnership(): false {
  return false;
}

/** Sensitive ops that require merchant-owner even if employees.manage is held. */
export const MERCHANT_OWNER_REQUIRED_OPERATIONS = [
  "employee.create_admin",
  "employee.assign_admin_role",
  "employee.reset_admin_pin",
  "employee.bootstrap_first_admin",
  // EMP.OWNER.1 — reserved for EMP.DEVICE.1 (device ↔ employee assignment).
  "device.assign_employees",
] as const;

export type MerchantOwnerRequiredOperation =
  (typeof MERCHANT_OWNER_REQUIRED_OPERATIONS)[number];
