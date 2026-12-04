/**
 * EMP.1b.3 — POS employee directory device gate (mocked inject).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  listEmployeeDirectory: vi.fn(),
  loginEmployeeWithPin: vi.fn(),
  authorizeEmployeeSession: vi.fn(),
  revokeEmployeeSession: vi.fn(),
  createEmployeeLoginDeps: vi.fn(() => ({})),
  createEmployeeAuthMiddlewareDeps: vi.fn(() => ({})),
  assertDeviceAlreadyAuthenticated: vi.fn(),
  decodeEmployeeSessionToken: vi.fn(),
  checkEmployeeDirectoryRateLimit: vi.fn(() => ({ allowed: true })),
}));

vi.mock("../../lib/posDeviceAuth.js", () => ({
  authenticatePosDevice: mocks.authenticatePosDevice,
  formatPosDeviceAuthFailure: (auth: {
    error?: string;
    code?: string;
    message?: string;
  }) => ({
    ok: false,
    error: auth.error,
    code: auth.code,
    message: auth.message,
  }),
}));

vi.mock("../../lib/employees/employeeManagementService.js", () => ({
  listEmployeeDirectory: mocks.listEmployeeDirectory,
}));

vi.mock("../../lib/employees/employeeDirectoryRateLimit.js", () => ({
  checkEmployeeDirectoryRateLimit: mocks.checkEmployeeDirectoryRateLimit,
}));

vi.mock("../../lib/employees/employeeLogin.js", () => ({
  loginEmployeeWithPin: mocks.loginEmployeeWithPin,
}));

vi.mock("../../lib/employees/employeeAuthMiddleware.js", () => ({
  authorizeEmployeeSession: mocks.authorizeEmployeeSession,
}));

vi.mock("../../lib/employees/employeeSessionStore.js", () => ({
  createEmployeeLoginDeps: mocks.createEmployeeLoginDeps,
  createEmployeeAuthMiddlewareDeps: mocks.createEmployeeAuthMiddlewareDeps,
  assertDeviceAlreadyAuthenticated: mocks.assertDeviceAlreadyAuthenticated,
  revokeEmployeeSession: mocks.revokeEmployeeSession,
}));

vi.mock("../../lib/employees/employeeSessionToken.js", () => ({
  decodeEmployeeSessionToken: mocks.decodeEmployeeSessionToken,
}));

import { registerPosEmployeeRoutes } from "../pos-employees.js";

async function buildApp() {
  const app = Fastify();
  await registerPosEmployeeRoutes(app);
  return app;
}

describe("GET /pos/employees/directory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.checkEmployeeDirectoryRateLimit.mockReturnValue({ allowed: true });
  });

  it("19. device-authorized directory returns active employees only from service", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: true,
      context: {
        orgId: "org-1",
        customerId: null,
        deviceId: "d1",
        licenseId: "lic-1",
      },
    });
    mocks.listEmployeeDirectory.mockResolvedValue({
      ok: true,
      employees: [{ id: "e1", displayName: "Ada", role: "CASHIER" }],
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "GET",
      url: "/pos/employees/directory?deviceId=d1&licenseKey=k1",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().employees[0]).toEqual({
      id: "e1",
      displayName: "Ada",
      role: "CASHIER",
    });
    expect(res.json().employees[0]).not.toHaveProperty("pinHash");
    expect(mocks.listEmployeeDirectory).toHaveBeenCalledWith({ orgId: "org-1", deviceId: "d1" });
    await app.close();
  });

  it("20. released/blocked/unauthorized device denied", async () => {
    for (const denial of [
      {
        ok: false as const,
        code: "DEVICE_RELEASED",
        message: "released",
        statusCode: 403 as const,
      },
      {
        ok: false as const,
        code: "DEVICE_BLOCKED",
        message: "blocked",
        statusCode: 403 as const,
      },
      {
        ok: false as const,
        error: "invalid_license",
        statusCode: 403 as const,
      },
    ]) {
      mocks.authenticatePosDevice.mockResolvedValue(denial);
      const app = await buildApp();
      const res = await app.inject({
        method: "GET",
        url: "/pos/employees/directory?deviceId=d1&licenseKey=k1",
      });
      expect(res.statusCode).toBe(403);
      expect(mocks.listEmployeeDirectory).not.toHaveBeenCalled();
      await app.close();
      mocks.listEmployeeDirectory.mockClear();
    }
  });

  it("22. directory org comes from device context not query", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: true,
      context: {
        orgId: "org-device",
        customerId: null,
        deviceId: "d1",
        licenseId: "lic-1",
      },
    });
    mocks.listEmployeeDirectory.mockResolvedValue({ ok: true, employees: [] });
    const app = await buildApp();
    await app.inject({
      method: "GET",
      url: "/pos/employees/directory?deviceId=d1&licenseKey=k1&orgId=attacker-org",
    });
    expect(mocks.listEmployeeDirectory).toHaveBeenCalledWith({
      orgId: "org-device",
      deviceId: "d1",
    });
    await app.close();
  });
});
