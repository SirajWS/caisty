/**
 * EMP.1b.3 — Portal employee management route authorization (mocked unit/inject).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

const mocks = vi.hoisted(() => ({
  requireMerchantOwner: vi.fn(),
  createEmployee: vi.fn(),
  listEmployeesForOrg: vi.fn(),
  getEmployeeForOrg: vi.fn(),
  updateEmployee: vi.fn(),
  deactivateEmployee: vi.fn(),
  reactivateEmployee: vi.fn(),
  resetEmployeePin: vi.fn(),
  setEmployeePermissionOverrides: vi.fn(),
}));

vi.mock("../../lib/employees/merchantOwnerAuth.js", () => ({
  requireMerchantOwner: mocks.requireMerchantOwner,
}));

vi.mock("../../lib/employees/employeeManagementService.js", () => ({
  createEmployee: mocks.createEmployee,
  listEmployeesForOrg: mocks.listEmployeesForOrg,
  getEmployeeForOrg: mocks.getEmployeeForOrg,
  updateEmployee: mocks.updateEmployee,
  deactivateEmployee: mocks.deactivateEmployee,
  reactivateEmployee: mocks.reactivateEmployee,
  resetEmployeePin: mocks.resetEmployeePin,
  setEmployeePermissionOverrides: mocks.setEmployeePermissionOverrides,
}));

import { registerPortalEmployeeRoutes } from "../portal-employees.js";

async function buildApp() {
  const app = Fastify();
  await registerPortalEmployeeRoutes(app);
  return app;
}

const owner = {
  actorType: "merchant_owner" as const,
  customerId: "cust-1",
  orgId: "org-1",
  email: "owner@example.com",
};

describe("portal employee management routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("2. unauthorized creation denied", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({
      ok: false,
      statusCode: 401,
      code: "TOKEN_MISSING",
      message: "Invalid or missing portal token",
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/portal/employees",
      payload: { displayName: "Ada", role: "CASHIER", pin: "1234" },
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.createEmployee).not.toHaveBeenCalled();
    await app.close();
  });

  it("1. authorized employee creation", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.createEmployee.mockResolvedValue({
      ok: true,
      employee: {
        id: "e1",
        orgId: "org-1",
        displayName: "Ada",
        role: "CASHIER",
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        deactivatedAt: null,
      },
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/portal/employees",
      headers: { authorization: "Bearer portal" },
      payload: { displayName: "Ada", role: "CASHIER", pin: "1234" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().employee).not.toHaveProperty("pinHash");
    expect(mocks.createEmployee).toHaveBeenCalledOnce();
    await app.close();
  });

  it("rejects client-supplied orgId", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/portal/employees",
      headers: { authorization: "Bearer portal" },
      payload: {
        orgId: "other-org",
        displayName: "Ada",
        role: "CASHIER",
        pin: "1234",
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.createEmployee).not.toHaveBeenCalled();
    await app.close();
  });

  it("4–5. list uses merchant-owner org scope", async () => {
    mocks.requireMerchantOwner.mockResolvedValue({ ok: true, actor: owner });
    mocks.listEmployeesForOrg.mockResolvedValue({
      ok: true,
      employees: [],
      total: 0,
      limit: 20,
      offset: 0,
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/portal/employees?search=Ada&role=CASHIER&status=active&page=1",
      headers: { authorization: "Bearer portal" },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.listEmployeesForOrg).toHaveBeenCalledWith(
      expect.objectContaining({
        actor: owner,
        search: "Ada",
        role: "CASHIER",
        status: "active",
      }),
    );
    await app.close();
  });
});
