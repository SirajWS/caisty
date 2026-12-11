import { createHash, timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import { licenses } from "../db/schema/licenses.js";
import {
  evaluateDevicePosAccess,
  type DeviceAccessDenialCode,
} from "./deviceAccessPolicy.js";
import {
  formatDeviceAccessDenial,
  httpStatusForDeviceAccessCode,
} from "./deviceAccessResponse.js";
import { findDeviceById } from "./deviceLifecycleService.js";

export type PosDeviceAuthContext = {
  orgId: string;
  customerId: string | null;
  deviceId: string;
  licenseId: string;
};

export type PosDeviceAuthError =
  | "invalid_request"
  | "conflicting_credentials"
  | "invalid_license"
  | "license_expired"
  | "license_key_required"
  | "device_not_found";

export type PosDeviceAuthPolicyDenial = {
  ok: false;
  code: DeviceAccessDenialCode;
  message: string;
  statusCode: 403;
};

export type PosDeviceAuthResult =
  | { ok: true; context: PosDeviceAuthContext }
  | { ok: false; error: PosDeviceAuthError; statusCode: 400 | 401 | 403 | 404 }
  | PosDeviceAuthPolicyDenial;

export function policyDenialToAuthResult(denial: {
  code: DeviceAccessDenialCode;
  message: string;
}): PosDeviceAuthPolicyDenial {
  return {
    ok: false,
    code: denial.code,
    message: denial.message,
    statusCode: httpStatusForDeviceAccessCode(denial.code),
  };
}

function buildAuthContext(
  device: NonNullable<Awaited<ReturnType<typeof findDeviceById>>>,
  license: typeof licenses.$inferSelect,
): PosDeviceAuthResult {
  const resolvedOrgId = String(device.orgId ?? "").trim();
  if (!resolvedOrgId) {
    return policyDenialToAuthResult({
      code: "DEVICE_ORG_MISMATCH",
      message: "Device organization context is missing.",
    });
  }

  return {
    ok: true,
    context: {
      orgId: resolvedOrgId,
      customerId: device.customerId ?? license.customerId ?? null,
      deviceId: device.id,
      licenseId: license.id,
    },
  };
}

export async function authenticatePosDevice(input: {
  deviceId?: string;
  licenseKey?: string;
  allowExpired?: boolean;
}): Promise<PosDeviceAuthResult> {
  const deviceId = input.deviceId?.trim();
  const licenseKey = input.licenseKey?.trim();

  if (!deviceId || !licenseKey) {
    return {
      ok: false,
      error: "invalid_request",
      statusCode: 400,
    };
  }

  const device = await findDeviceById(deviceId);

  if (!device) {
    return { ok: false, error: "device_not_found", statusCode: 404 };
  }

  const [license] = await db
    .select()
    .from(licenses)
    .where(eq(licenses.key, licenseKey))
    .limit(1);

  if (!license || !["active", "expired"].includes(license.status) || (license.validFrom && license.validFrom > new Date())) {
    return { ok: false, error: "invalid_license", statusCode: 403 };
  }

  const access = evaluateDevicePosAccess({
    device: {
      orgId: String(device.orgId),
      status: device.status,
      licenseId: device.licenseId,
    },
    license: {
      id: String(license.id),
      orgId: String(license.orgId),
    },
  });

  if (!access.allowed) {
    return policyDenialToAuthResult(access);
  }

  if (!input.allowExpired && (license.status === "expired" || (license.validUntil && license.validUntil.getTime() <= Date.now()))) {
    return { ok: false, error: "license_expired", statusCode: 403 };
  }
  return buildAuthContext(device, license);
}

/**
 * Never upgrades device status — caller updates timestamps only.
 */
/** Constant-time comparison of a presented licence key with the stored one. */
export function licenseKeyMatches(presented: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const a = createHash("sha256").update(presented.trim(), "utf8").digest();
  const b = createHash("sha256").update(String(stored).trim(), "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * LICENSE.RECOVERY.1a — heartbeat authentication.
 *
 * Non-active devices (pending, released, rejected, blocked) only receive their
 * status denial, exactly as before: nothing is written, so no key is needed.
 * An ACTIVE device may only be refreshed with the current key of the licence it
 * is bound to. A missing key answers `license_key_required` (401, not a device
 * state, so clients do not lock or release the station); a wrong or rotated key
 * answers `invalid_license` (403), the same shape as every other POS route.
 */
export async function authenticateDeviceHeartbeat(
  deviceId: string,
  licenseKey?: string | null,
): Promise<PosDeviceAuthResult> {
  const device = await findDeviceById(deviceId);

  if (!device) {
    return { ok: false, error: "device_not_found", statusCode: 404 };
  }

  if (device.status !== "active" || !device.licenseId?.trim()) {
    const access = evaluateDevicePosAccess({
      device: {
        orgId: String(device.orgId),
        status: device.status,
        licenseId: device.licenseId,
      },
      license: {
        id: device.licenseId ?? "",
        orgId: String(device.orgId),
      },
    });
    if (!access.allowed) {
      return policyDenialToAuthResult(access);
    }
  }

  const presentedKey = typeof licenseKey === "string" ? licenseKey.trim() : "";
  if (!presentedKey) {
    return { ok: false, error: "license_key_required", statusCode: 401 };
  }

  const [license] = await db
    .select()
    .from(licenses)
    .where(eq(licenses.id, device.licenseId!))
    .limit(1);

  if (!license || !["active", "expired"].includes(license.status) || (license.validFrom && license.validFrom > new Date()) || !licenseKeyMatches(presentedKey, license.key)) {
    return { ok: false, error: "invalid_license", statusCode: 403 };
  }

  const access = evaluateDevicePosAccess({
    device: {
      orgId: String(device.orgId),
      status: device.status,
      licenseId: device.licenseId,
    },
    license: {
      id: String(license.id),
      orgId: String(license.orgId),
    },
  });

  if (!access.allowed) {
    return policyDenialToAuthResult(access);
  }

  return buildAuthContext(device, license);
}

export function formatPosDeviceAuthFailure(
  result: Exclude<PosDeviceAuthResult, { ok: true }>,
) {
  if ("code" in result && result.ok === false && "message" in result) {
    return formatDeviceAccessDenial({
      code: result.code,
      message: result.message,
    });
  }

  if (result.error === "device_not_found") {
    return {
      ok: false as const,
      reason: "device_not_found",
      message: "Device not found.",
    };
  }

  if (result.error === "invalid_request") {
    return {
      ok: false as const,
      reason: "invalid_request",
      message: "deviceId and licenseKey are required.",
    };
  }

  if (result.error === "conflicting_credentials") {
    return {
      ok: false as const,
      reason: "conflicting_credentials",
      message: "Device credentials in headers and query parameters do not match.",
    };
  }

  if (result.error === "license_key_required") {
    return {
      ok: false as const,
      error: "license_key_required",
      message: "licenseKey is required.",
    };
  }

  if (result.error === "invalid_license") {
    return {
      ok: false as const,
      error: "invalid_license",
    };
  }

  return { ok: false as const, error: result.error };
}
