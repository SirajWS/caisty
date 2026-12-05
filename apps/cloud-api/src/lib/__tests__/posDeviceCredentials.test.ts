// OPS.LOG.1 — header-first device credentials with legacy query support.
// Synthetic credentials only; device validation itself is mocked here and
// covered unchanged by the existing posDeviceAuth tests.
import { beforeEach, describe, expect, it, vi } from "vitest";

const authenticatePosDevice = vi.hoisted(() => vi.fn());
vi.mock("../posDeviceAuth.js", () => ({ authenticatePosDevice }));

import {
  authenticatePosDeviceRequest,
  getLegacyQueryCredentialUseCount,
  resolvePosDeviceCredentials,
} from "../posDeviceCredentials.js";

const DEVICE = "11111111-2222-4333-8444-555555555555";
const OTHER_DEVICE = "66666666-2222-4333-8444-555555555555";
const LICENSE = "SYNT-ABCD-EFGH-JKLM";
const OTHER_LICENSE = "SYNT-ZZZZ-YYYY-XXXX";

function req(headers: Record<string, unknown> = {}, query: Record<string, unknown> = {}) {
  const warn = vi.fn();
  return {
    request: {
      headers,
      query,
      method: "GET",
      routeOptions: { url: "/pos/catalog" },
      log: { warn } as never,
    } as never,
    warn,
  };
}

describe("resolvePosDeviceCredentials", () => {
  it("uses headers without counting a legacy use", () => {
    const before = getLegacyQueryCredentialUseCount();
    const { request, warn } = req({ "x-device-id": DEVICE, "x-license-key": LICENSE });
    expect(resolvePosDeviceCredentials(request)).toEqual({
      ok: true, deviceId: DEVICE, licenseKey: LICENSE, source: "header", legacyQuery: false,
    });
    expect(getLegacyQueryCredentialUseCount()).toBe(before);
    expect(warn).not.toHaveBeenCalled();
  });

  it("accepts legacy query credentials, counts them and logs without values", () => {
    const before = getLegacyQueryCredentialUseCount();
    const { request, warn } = req({}, { deviceId: DEVICE, licenseKey: LICENSE });
    const r = resolvePosDeviceCredentials(request);
    expect(r).toMatchObject({ ok: true, deviceId: DEVICE, licenseKey: LICENSE, source: "query", legacyQuery: true });
    expect(getLegacyQueryCredentialUseCount()).toBe(before + 1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(LICENSE);
    expect(warn.mock.calls[0][0]).toMatchObject({ deprecation: "device_credentials_in_query", route: "/pos/catalog" });
  });

  it("accepts identical header and query values (old clients send both)", () => {
    const { request } = req(
      { "x-device-id": DEVICE, "x-license-key": LICENSE },
      { deviceId: DEVICE, licenseKey: LICENSE },
    );
    expect(resolvePosDeviceCredentials(request)).toMatchObject({ ok: true, deviceId: DEVICE, licenseKey: LICENSE, source: "header" });
  });

  it("rejects conflicting license keys or device ids", () => {
    expect(resolvePosDeviceCredentials(req({ "x-license-key": LICENSE }, { licenseKey: OTHER_LICENSE }).request))
      .toEqual({ ok: false, error: "conflicting_credentials" });
    expect(resolvePosDeviceCredentials(req({ "x-device-id": DEVICE }, { deviceId: OTHER_DEVICE }).request))
      .toEqual({ ok: false, error: "conflicting_credentials" });
  });

  it("rejects repeated headers and array/non-string query values", () => {
    expect(resolvePosDeviceCredentials(req({ "x-license-key": [LICENSE, OTHER_LICENSE] }).request))
      .toEqual({ ok: false, error: "invalid_request" });
    expect(resolvePosDeviceCredentials(req({}, { licenseKey: [LICENSE, LICENSE] }).request))
      .toEqual({ ok: false, error: "invalid_request" });
  });

  it("combines a header device id with a header license key only", () => {
    const { request } = req({ "x-device-id": ` ${DEVICE} `, "x-license-key": ` ${LICENSE} ` });
    expect(resolvePosDeviceCredentials(request)).toMatchObject({ deviceId: DEVICE, licenseKey: LICENSE });
  });
});

describe("authenticatePosDeviceRequest", () => {
  beforeEach(() => {
    authenticatePosDevice.mockReset();
    authenticatePosDevice.mockResolvedValue({ ok: true, context: { orgId: "o", customerId: null, deviceId: DEVICE, licenseId: "l" } });
  });

  it("passes header credentials to the unchanged device validation", async () => {
    const r = await authenticatePosDeviceRequest(req({ "x-device-id": DEVICE, "x-license-key": LICENSE }).request);
    expect(r.ok).toBe(true);
    expect(authenticatePosDevice).toHaveBeenCalledWith({ deviceId: DEVICE, licenseKey: LICENSE });
  });

  it("returns 400 for conflicts without touching validation", async () => {
    const r = await authenticatePosDeviceRequest(req({ "x-license-key": LICENSE }, { licenseKey: OTHER_LICENSE }).request);
    expect(r).toEqual({ ok: false, error: "conflicting_credentials", statusCode: 400 });
    expect(authenticatePosDevice).not.toHaveBeenCalled();
  });

  it("missing credentials still reach validation, which rejects them", async () => {
    authenticatePosDevice.mockResolvedValue({ ok: false, error: "invalid_request", statusCode: 400 });
    const r = await authenticatePosDeviceRequest(req().request);
    expect(r).toEqual({ ok: false, error: "invalid_request", statusCode: 400 });
    expect(authenticatePosDevice).toHaveBeenCalledWith({ deviceId: undefined, licenseKey: undefined });
  });
});
