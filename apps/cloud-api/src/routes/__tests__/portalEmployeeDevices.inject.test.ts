/**
 * EMP.DEVICE.1 — Portal assignment routes (mocked owner auth + service).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

const mocks = vi.hoisted(() => ({
  requireMerchantOwner: vi.fn(),
  assignEmployeeToDevice: vi.fn(),
  unassignEmployeeFromDevice: vi.fn(),
  listDeviceEmployeeAssignments: vi.fn(),
  listEmployeeDeviceAssignments: vi.fn(),
}));

vi.mock("../../lib/employees/merchantOwnerAuth.js", () => ({
  requireMerchantOwner: mocks.requireMerchantOwner,
}));

vi.mock("../../lib/employees/employeeDeviceAssignments.js", () => ({
  assignEmployeeToDevice: mocks.assignEmployeeToDevice,
  unassignEmployeeFromDevice: mocks.unassignEmployeeFromDevice,
  listDeviceEmployeeAssignments: mocks.listDeviceEmployeeAssignments,
  listEmployeeDeviceAssignments: mocks.listEmployeeDeviceAssignments,
}));

import { registerPortalEmployeeDeviceRoutes } from "../portal-employee-devices.js";

const owner = {
  actorType: "merchant_owner",
  customerId: "c1",
  orgId: "org-1",
  email: null,
  ownership: "organization_owner",
};

async function buildApp() {
  const app = Fastify();
  await registerPortalEmployeeDeviceRoutes(app);
  await app.ready();
  return app;
}

const PAIR = "/portal/devices/d1/employees/e1";

describe("EMP.DEVICE.1 portal assignment routes", () => {
  beforeEach(() => {
    for (const m of Object.values(mocks)) m.mockReset();
  });

  it("rejects callers that are not the organization owner", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({
      ok: false,
      statusCode: 403,
      code: "NOT_ORG_OWNER",
      message: "Only the organization owner can perform this action.",
    });
    const app = await buildApp();
    for (const [method, url] of [
      ["PUT", PAIR],
      ["DELETE", PAIR],
      ["GET", "/portal/devices/d1/employees"],
      ["GET", "/portal/employees/e1/devices"],
    ] as const) {
      const res = await app.inject({ method, url, headers: { authorization: "Bearer x" } });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json()).toMatchObject({ ok: false, code: "NOT_ORG_OWNER" });
    }
    expect(mocks.assignEmployeeToDevice).not.toHaveBeenCalled();
    expect(mocks.unassignEmployeeFromDevice).not.toHaveBeenCalled();
    await app.close();
  });

  it("refuses a client-supplied orgId before authenticating", async () => {
    const app = await buildApp();
    const res = await app.inject({ method: "PUT", url: PAIR, payload: { orgId: "attacker" } });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "forbidden_field" });
    const q = await app.inject({ method: "GET", url: "/portal/devices/d1/employees?orgId=attacker" });
    expect(q.statusCode).toBe(403);
    expect(mocks.requireMerchantOwner).not.toHaveBeenCalled();
    await app.close();
  });

  it("assigns with the verified owner actor and path ids (201 new, 200 existing)", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.assignEmployeeToDevice.mockResolvedValueOnce({ ok: true, created: true, assignment: { id: "a1" } });
    mocks.assignEmployeeToDevice.mockResolvedValueOnce({ ok: true, created: false, assignment: { id: "a1" } });
    const app = await buildApp();
    expect((await app.inject({ method: "PUT", url: PAIR })).statusCode).toBe(201);
    expect((await app.inject({ method: "PUT", url: PAIR })).statusCode).toBe(200);
    expect(mocks.assignEmployeeToDevice).toHaveBeenCalledWith({ actor: owner, employeeId: "e1", deviceId: "d1" });
    await app.close();
  });

  it("maps service failures to their status codes", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.assignEmployeeToDevice.mockResolvedValue({
      ok: false,
      statusCode: 409,
      code: "DEVICE_NOT_ASSIGNABLE",
      message: "Device cannot receive employee assignments (DEVICE_BLOCKED).",
    });
    mocks.unassignEmployeeFromDevice.mockResolvedValue({
      ok: false,
      statusCode: 404,
      code: "ASSIGNMENT_NOT_FOUND",
      message: "Employee is not assigned to this device.",
    });
    const app = await buildApp();
    const put = await app.inject({ method: "PUT", url: PAIR });
    expect(put.statusCode).toBe(409);
    expect(put.json()).toMatchObject({ ok: false, code: "DEVICE_NOT_ASSIGNABLE" });
    const del = await app.inject({ method: "DELETE", url: PAIR });
    expect(del.statusCode).toBe(404);
    await app.close();
  });

  it("unassign reports revoked sessions", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.unassignEmployeeFromDevice.mockResolvedValue({ ok: true, sessionsRevoked: 2 });
    const app = await buildApp();
    const res = await app.inject({ method: "DELETE", url: PAIR });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, sessionsRevoked: 2 });
    expect(mocks.unassignEmployeeFromDevice).toHaveBeenCalledWith({ actor: owner, employeeId: "e1", deviceId: "d1" });
    await app.close();
  });
});
