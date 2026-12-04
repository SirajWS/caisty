/**
 * EMP.DEVICE.2 — rename routes (mocked owner/device/session auth + service).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

const mocks = vi.hoisted(() => ({
  requireMerchantOwner: vi.fn(),
  authenticatePosDevice: vi.fn(),
  authorizeEmployeeSession: vi.fn(),
  renameOrgDevice: vi.fn(),
}));

vi.mock("../../lib/employees/merchantOwnerAuth.js", () => ({
  requireMerchantOwner: mocks.requireMerchantOwner,
}));
vi.mock("../../lib/posDeviceAuth.js", () => ({
  authenticatePosDevice: mocks.authenticatePosDevice,
  formatPosDeviceAuthFailure: (r: { code?: string }) => ({ ok: false, code: r.code ?? "device_auth" }),
}));
vi.mock("../../lib/employees/employeeAuthMiddleware.js", () => ({
  authorizeEmployeeSession: mocks.authorizeEmployeeSession,
}));
vi.mock("../../lib/employees/employeeSessionStore.js", () => ({
  assertDeviceAlreadyAuthenticated: vi.fn(),
  createEmployeeAuthMiddlewareDeps: () => ({}),
}));
vi.mock("../../lib/deviceRenameService.js", () => ({
  renameOrgDevice: mocks.renameOrgDevice,
}));

import { registerDeviceNameRoutes } from "../device-name.js";

const DEV = "7cb91eac-151d-4a77-9002-c7cbc7cb261e";
const owner = {
  actorType: "merchant_owner",
  customerId: "c1",
  orgId: "org-1",
  email: null,
  ownership: "organization_owner",
};
const renamed = { ok: true, changed: true, device: { id: DEV, name: "Bar", stationCode: "K19" } };

async function buildApp() {
  const app = Fastify();
  await registerDeviceNameRoutes(app);
  await app.ready();
  return app;
}

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
});

describe("EMP.DEVICE.2 PUT /portal/devices/:deviceId/name", () => {
  it("only the organization owner may rename", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({
      ok: false,
      statusCode: 403,
      code: "NOT_ORG_OWNER",
      message: "Only the organization owner can perform this action.",
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: `/portal/devices/${DEV}/name`,
      headers: { authorization: "Bearer x" },
      payload: { name: "Bar" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "NOT_ORG_OWNER" });
    expect(mocks.renameOrgDevice).not.toHaveBeenCalled();
    await app.close();
  });

  it("refuses a client-supplied orgId", async () => {
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: `/portal/devices/${DEV}/name`,
      payload: { name: "Bar", orgId: "attacker" },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.requireMerchantOwner).not.toHaveBeenCalled();
    await app.close();
  });

  it("renames with the owner's org from authentication", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.renameOrgDevice.mockResolvedValue(renamed);
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: `/portal/devices/${DEV}/name`,
      headers: { authorization: "Bearer x" },
      payload: { name: "Bar" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(renamed);
    expect(mocks.renameOrgDevice).toHaveBeenCalledWith({
      actor: { actorType: "merchant_owner", orgId: "org-1", customerId: "c1" },
      deviceId: DEV,
      name: "Bar",
    });
    await app.close();
  });

  it("maps service failures to their status", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.renameOrgDevice.mockResolvedValue({
      ok: false,
      statusCode: 400,
      code: "INVALID_DEVICE_NAME",
      message: "Device name is invalid.",
      reason: "too_long",
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: `/portal/devices/${DEV}/name`,
      headers: { authorization: "Bearer x" },
      payload: { name: "x" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: "INVALID_DEVICE_NAME", reason: "too_long" });
    await app.close();
  });
});

describe("EMP.DEVICE.2 PUT /pos/device/name", () => {
  const device = { ok: true, context: { orgId: "org-1", deviceId: DEV, customerId: null, licenseId: "l1" } };

  it("rejects without valid device credentials", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({ ok: false, statusCode: 401, code: "device_auth" });
    const app = await buildApp();
    const res = await app.inject({ method: "PUT", url: "/pos/device/name", payload: { name: "Bar" } });
    expect(res.statusCode).toBe(401);
    expect(mocks.authorizeEmployeeSession).not.toHaveBeenCalled();
    expect(mocks.renameOrgDevice).not.toHaveBeenCalled();
    await app.close();
  });

  it("requires an employee session with cloud.manage", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(device);
    mocks.authorizeEmployeeSession.mockResolvedValue({
      ok: false,
      statusCode: 403,
      code: "PERMISSION_DENIED",
      message: "Permission denied.",
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: "/pos/device/name",
      headers: { authorization: "Bearer cashier" },
      payload: { deviceId: DEV, licenseKey: "k", name: "Bar" },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.authorizeEmployeeSession).toHaveBeenCalledWith(
      expect.objectContaining({ requiredPermission: "cloud.manage", deviceId: DEV, deviceOrgId: "org-1" }),
      expect.anything(),
    );
    expect(mocks.renameOrgDevice).not.toHaveBeenCalled();
    await app.close();
  });

  it("renames only the authenticated device", async () => {
    mocks.authenticatePosDevice.mockResolvedValue(device);
    mocks.authorizeEmployeeSession.mockResolvedValue({ ok: true, context: { employeeId: "e1" } });
    mocks.renameOrgDevice.mockResolvedValue(renamed);
    const app = await buildApp();
    const res = await app.inject({
      method: "PUT",
      url: "/pos/device/name",
      headers: { authorization: "Bearer admin" },
      payload: { deviceId: DEV, licenseKey: "k", name: "Bar" },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.renameOrgDevice).toHaveBeenCalledWith({
      actor: { actorType: "employee_admin", orgId: "org-1", employeeId: "e1", deviceId: DEV },
      deviceId: DEV,
      name: "Bar",
    });
    await app.close();
  });
});
