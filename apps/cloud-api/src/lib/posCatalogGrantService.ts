import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { customers } from "../db/schema/customers.js";
import { findDeviceById } from "./deviceLifecycleService.js";
import { isCatalogUuid } from "./catalogProductValidation.js";
import {
  CATALOG_GRANT_SCOPE,
  signCatalogGrant,
  type CatalogGrantPayload,
} from "./catalogGrant.js";
import type { PortalJwtPayload } from "./portalJwt.js";

function failure(code: string, message: string, statusCode: number) {
  return { ok: false as const, code, message, statusCode };
}

async function assertEligiblePortalAndDevice(input: {
  customerId: string;
  orgId: string;
  deviceId: string;
}) {
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, input.customerId))
    .limit(1);

  if (!customer) {
    return failure("GRANT_INSUFFICIENT", "Portal account was not found.", 403);
  }

  const customerOrgId = String(customer.orgId || "").trim();
  if (!customerOrgId || customerOrgId !== input.orgId) {
    return failure(
      "GRANT_WRONG_ORG",
      "Portal account is not a member of this organization.",
      403,
    );
  }

  const portalStatus = String(customer.portalStatus || "").toLowerCase();
  const accountStatus = String(customer.status || "").toLowerCase();
  if (portalStatus !== "active" || (accountStatus && accountStatus !== "active")) {
    return failure(
      "GRANT_INSUFFICIENT",
      "Portal account is not permitted to manage the catalog.",
      403,
    );
  }

  const device = await findDeviceById(input.deviceId);
  if (!device) {
    return failure("GRANT_WRONG_DEVICE", "POS device was not found.", 403);
  }
  if (String(device.orgId || "") !== customerOrgId) {
    return failure(
      "GRANT_WRONG_ORG",
      "POS device does not belong to this organization.",
      403,
    );
  }
  if (String(device.status || "").toLowerCase() !== "active") {
    return failure(
      "GRANT_WRONG_DEVICE",
      "POS device is not active for catalog management.",
      403,
    );
  }

  return { ok: true as const, customer, device, customerOrgId };
}

export async function assertCatalogGrantAccount(grant: CatalogGrantPayload) {
  const checked = await assertEligiblePortalAndDevice({
    customerId: grant.customerId,
    orgId: grant.orgId,
    deviceId: grant.deviceId,
  });
  if (!checked.ok) return checked;
  return { ok: true as const };
}

export async function issuePosCatalogGrant(
  portal: PortalJwtPayload,
  deviceIdRaw: unknown,
) {
  const deviceId = String(deviceIdRaw ?? "").trim();
  if (!isCatalogUuid(deviceId)) {
    return failure("invalid_device", "deviceId must be a valid device UUID.", 422);
  }

  const checked = await assertEligiblePortalAndDevice({
    customerId: portal.customerId,
    orgId: portal.orgId,
    deviceId,
  });
  if (!checked.ok) return checked;

  const signed = signCatalogGrant({
    customerId: checked.customer.id,
    orgId: checked.customerOrgId,
    deviceId: checked.device.id,
  });

  return {
    ok: true as const,
    data: {
      token: signed.token,
      expiresAt: signed.expiresAt,
      expiresInSeconds: signed.expiresInSeconds,
      scope: CATALOG_GRANT_SCOPE,
      orgId: checked.customerOrgId,
      deviceId: checked.device.id,
    },
  };
}
