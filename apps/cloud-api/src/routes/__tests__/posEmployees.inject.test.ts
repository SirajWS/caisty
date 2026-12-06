/**
 * EMP.1b.2 — Route-level device auth gate for employee login (mocked).
 * Does not write staging data.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

const mocks = vi.hoisted(() => ({
  authenticatePosDevice: vi.fn(),
  loginEmployeeWithPin: vi.fn(),
  authorizeEmployeeSession: vi.fn(),
  revokeEmployeeSession: vi.fn(),
  createEmployeeLoginDeps: vi.fn(() => ({})),
  createEmployeeAuthMiddlewareDeps: vi.fn(() => ({})),
  assertDeviceAlreadyAuthenticated: vi.fn(),
  decodeEmployeeSessionToken: vi.fn(),
}));

vi.mock("../../lib/posDeviceAuth.js", () => ({
  authenticatePosDevice: mocks.authenticatePosDevice,
  formatPosDeviceAuthFailure: (auth: {
    error?: string;
    code?: string;
    message?: string;
    statusCode: number;
  }) => ({
    ok: false,
    error: auth.error,
    code: auth.code,
    message: auth.message,
  }),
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

// AUDIT.LOGIN.1 — keep this route test free of database writes.
vi.mock("../../lib/employees/employeeAuthEvents.js", () => ({
  loginAuthEventToInput: vi.fn(() => ({})),
  recordEmployeeAuthEvent: vi.fn(async () => true),
  sessionDedupeKey: vi.fn(() => "k"),
}));

import { registerPosEmployeeRoutes } from "../pos-employees.js";

async function buildApp() {
  const app = Fastify();
  await registerPosEmployeeRoutes(app);
  return app;
}

describe("POST /pos/employees/login device gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("7. unauthorized / invalid device request is rejected before PIN check", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_request",
      statusCode: 400,
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: { employeeId: "e1", pin: "1234" },
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.loginEmployeeWithPin).not.toHaveBeenCalled();
    await app.close();
  });

  it("8. released device denied", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      code: "DEVICE_RELEASED",
      message: "Device has been released.",
      statusCode: 403,
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: {
        deviceId: "d1",
        licenseKey: "k1",
        employeeId: "e1",
        pin: "1234",
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.loginEmployeeWithPin).not.toHaveBeenCalled();
    await app.close();
  });

  it("9. blocked device denied", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      code: "DEVICE_BLOCKED",
      message: "Device is blocked.",
      statusCode: 403,
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: {
        deviceId: "d1",
        licenseKey: "k1",
        employeeId: "e1",
        pin: "1234",
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.loginEmployeeWithPin).not.toHaveBeenCalled();
    await app.close();
  });

  it("10. invalid or expired license denied", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: false,
      error: "invalid_license",
      statusCode: 403,
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: {
        deviceId: "d1",
        licenseKey: "expired",
        employeeId: "e1",
        pin: "1234",
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.loginEmployeeWithPin).not.toHaveBeenCalled();
    await app.close();
  });

  it("successful device auth reaches employee login", async () => {
    mocks.authenticatePosDevice.mockResolvedValue({
      ok: true,
      context: {
        orgId: "org-1",
        customerId: null,
        deviceId: "d1",
        licenseId: "lic-1",
      },
    });
    mocks.loginEmployeeWithPin.mockResolvedValue({
      ok: true,
      token: "tok",
      expiresAt: new Date().toISOString(),
      expiresInSeconds: 100,
      sessionId: "sid",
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
      role: "CASHIER",
      permissions: ["sales.create"],
      deviceId: "d1",
      orgId: "org-1",
    });
    const app = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/pos/employees/login",
      payload: {
        deviceId: "d1",
        licenseKey: "k1",
        employeeId: "e1",
        pin: "1234",
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.token).toBe("tok");
    expect(body).not.toHaveProperty("pinHash");
    // EMP.SALES.1 — Cloud vouches for the session's name; the POS cannot forge it.
    const { verifySessionNameProof } = await import("../../lib/employees/employeeSessionNameProof.js");
    expect(body.nameProof).toMatch(/^[0-9a-f]{64}$/);
    expect(verifySessionNameProof({ sessionId: "sid", employeeId: "e1", displayName: "Ada", proof: body.nameProof })).toBe(true);
    expect(verifySessionNameProof({ sessionId: "sid", employeeId: "e1", displayName: "Mallory", proof: body.nameProof })).toBe(false);
    expect(mocks.loginEmployeeWithPin).toHaveBeenCalledOnce();
    await app.close();
  });
});
