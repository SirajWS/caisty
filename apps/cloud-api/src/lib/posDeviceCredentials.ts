// OPS.LOG.1 — device credential transport.
//
// POS clients send device credentials in the `x-device-id` / `x-license-key`
// headers. Legacy clients that still send `deviceId` / `licenseKey` as query
// parameters are accepted during a transition window; their URLs are redacted
// in logs (logSanitizer) and each use is counted and logged without values.
// Header and query values that disagree are rejected — never silently merged.

import type { FastifyRequest } from "fastify";

import {
  authenticatePosDevice,
  type PosDeviceAuthResult,
} from "./posDeviceAuth.js";

export const DEVICE_ID_HEADER = "x-device-id";
export const LICENSE_KEY_HEADER = "x-license-key";

export type DeviceCredentialSource = "header" | "query" | "mixed" | "none";

export type ResolvedDeviceCredentials =
  | {
      ok: true;
      deviceId?: string;
      licenseKey?: string;
      source: DeviceCredentialSource;
      legacyQuery: boolean;
    }
  | { ok: false; error: "conflicting_credentials" | "invalid_request" };

type RequestLike = Pick<FastifyRequest, "headers" | "query"> & {
  log?: FastifyRequest["log"];
  routeOptions?: { url?: string };
  method?: string;
};

let legacyQueryCredentialUses = 0;

/** Legacy query-credential uses since process start (diagnostics/tests). */
export function getLegacyQueryCredentialUseCount(): number {
  return legacyQueryCredentialUses;
}

function headerValue(
  headers: FastifyRequest["headers"],
  name: string,
): { value?: string; invalid: boolean } {
  const raw = headers[name];
  if (raw === undefined) return { invalid: false };
  // Repeated headers are ambiguous: reject rather than pick one.
  if (Array.isArray(raw)) return { invalid: true };
  const trimmed = String(raw).trim();
  return { value: trimmed || undefined, invalid: false };
}

function queryValue(query: unknown, name: string): { value?: string; invalid: boolean } {
  if (!query || typeof query !== "object") return { invalid: false };
  const raw = (query as Record<string, unknown>)[name];
  if (raw === undefined || raw === null) return { invalid: false };
  if (Array.isArray(raw)) return { invalid: true };
  if (typeof raw !== "string") return { invalid: true };
  return { value: raw.trim() || undefined, invalid: false };
}

export function resolvePosDeviceCredentials(request: RequestLike): ResolvedDeviceCredentials {
  const hDevice = headerValue(request.headers, DEVICE_ID_HEADER);
  const hLicense = headerValue(request.headers, LICENSE_KEY_HEADER);
  const qDevice = queryValue(request.query, "deviceId");
  const qLicense = queryValue(request.query, "licenseKey");

  if (hDevice.invalid || hLicense.invalid || qDevice.invalid || qLicense.invalid) {
    return { ok: false, error: "invalid_request" };
  }
  if (
    (hDevice.value && qDevice.value && hDevice.value !== qDevice.value) ||
    (hLicense.value && qLicense.value && hLicense.value !== qLicense.value)
  ) {
    return { ok: false, error: "conflicting_credentials" };
  }

  const deviceId = hDevice.value ?? qDevice.value;
  const licenseKey = hLicense.value ?? qLicense.value;
  const fromHeader = Boolean(hDevice.value || hLicense.value);
  const fromQuery = Boolean(
    (qDevice.value && !hDevice.value) || (qLicense.value && !hLicense.value),
  );
  const legacyQuery = Boolean(qLicense.value);
  const source: DeviceCredentialSource =
    fromHeader && fromQuery ? "mixed" : fromHeader ? "header" : fromQuery ? "query" : "none";

  if (legacyQuery) {
    legacyQueryCredentialUses += 1;
    request.log?.warn(
      {
        deprecation: "device_credentials_in_query",
        route: request.routeOptions?.url,
        method: request.method,
        legacyQueryCredentialUses,
      },
      "Deprecated: device credentials sent as query parameters; send x-device-id / x-license-key headers",
    );
  }

  return { ok: true, deviceId, licenseKey, source, legacyQuery };
}

/**
 * LICENSE.RECOVERY.1a — licence key presented with a heartbeat: the
 * `x-license-key` header (current POS) or the body field `licenseKey` (every
 * POS release since July 2026 sends both). Never logged; disagreeing values
 * are rejected.
 */
export function resolveHeartbeatLicenseKey(request: {
  headers: FastifyRequest["headers"];
  body?: unknown;
}): { ok: true; licenseKey?: string } | { ok: false; error: "conflicting_credentials" | "invalid_request" } {
  const header = headerValue(request.headers, LICENSE_KEY_HEADER);
  if (header.invalid) return { ok: false, error: "invalid_request" };
  const raw =
    request.body && typeof request.body === "object"
      ? (request.body as Record<string, unknown>).licenseKey
      : undefined;
  if (raw !== undefined && raw !== null && typeof raw !== "string") {
    return { ok: false, error: "invalid_request" };
  }
  const fromBody = typeof raw === "string" ? raw.trim() || undefined : undefined;
  if (header.value && fromBody && header.value !== fromBody) {
    return { ok: false, error: "conflicting_credentials" };
  }
  return { ok: true, licenseKey: header.value ?? fromBody };
}

/**
 * Header-first device authentication for routes that historically read
 * credentials from the query string. Validation itself is unchanged
 * (authenticatePosDevice: device, active license, org/policy checks).
 */
export async function authenticatePosDeviceRequest(
  request: RequestLike,
  allowExpired = false,
): Promise<PosDeviceAuthResult> {
  const creds = resolvePosDeviceCredentials(request);
  if (!creds.ok) {
    return creds.error === "conflicting_credentials"
      ? { ok: false, error: "conflicting_credentials", statusCode: 400 }
      : { ok: false, error: "invalid_request", statusCode: 400 };
  }
  return authenticatePosDevice({ deviceId: creds.deviceId, licenseKey: creds.licenseKey, ...(allowExpired ? { allowExpired } : {}) });
}
