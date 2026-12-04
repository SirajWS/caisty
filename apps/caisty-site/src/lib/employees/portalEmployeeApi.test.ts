import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  getStoredPortalToken: vi.fn(() => "portal-jwt"),
  clearPortalToken: vi.fn(),
}));
vi.mock("../portalApi", () => auth);

import {
  assignEmployeeDevice,
  createPortalEmployee,
  listEmployeeDevices,
  listPortalEmployees,
  PortalEmployeeApiError,
  resetPortalEmployeePin,
  setPortalEmployeeActive,
  unassignEmployeeDevice,
  updatePortalEmployee,
} from "./portalEmployeeApi";

function res(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

function call(fetchMock: ReturnType<typeof vi.fn>, i = 0) {
  const [url, init] = fetchMock.mock.calls[i] as unknown as [string, RequestInit];
  return { url, init, body: init.body ? JSON.parse(String(init.body)) : undefined };
}

afterEach(() => {
  vi.unstubAllGlobals();
  auth.clearPortalToken.mockClear();
});

describe("EMP.PORTAL.1b employee API client", () => {
  it("creates an employee with name, role and PIN only (no orgId)", async () => {
    const fetchMock = vi.fn(async () => res(201, { ok: true, employee: { id: "e1" } }));
    vi.stubGlobal("fetch", fetchMock);
    await createPortalEmployee({ displayName: "Ada", role: "CASHIER", pin: "4821" });
    const c = call(fetchMock);
    expect(c.url).toMatch(/\/portal\/employees$/);
    expect(c.init.method).toBe("POST");
    expect(c.body).toEqual({ displayName: "Ada", role: "CASHIER", pin: "4821" });
    expect((c.init.headers as Record<string, string>).Authorization).toBe("Bearer portal-jwt");
  });

  it("updates, deactivates, reactivates and resets the PIN on the existing endpoints", async () => {
    const fetchMock = vi.fn(async () => res(200, { ok: true, employee: { id: "e1" } }));
    vi.stubGlobal("fetch", fetchMock);
    await updatePortalEmployee("e1", { role: "MANAGER" });
    await setPortalEmployeeActive("e1", false);
    await setPortalEmployeeActive("e1", true);
    await resetPortalEmployeePin("e1", "77001");
    expect(call(fetchMock, 0)).toMatchObject({ init: { method: "PATCH" }, body: { role: "MANAGER" } });
    expect(call(fetchMock, 0).url).toMatch(/\/portal\/employees\/e1$/);
    expect(call(fetchMock, 1).url).toMatch(/\/portal\/employees\/e1\/deactivate$/);
    expect(call(fetchMock, 2).url).toMatch(/\/portal\/employees\/e1\/reactivate$/);
    expect(call(fetchMock, 3)).toMatchObject({ body: { pin: "77001" } });
    expect(call(fetchMock, 3).url).toMatch(/\/portal\/employees\/e1\/reset-pin$/);
    for (let i = 0; i < 4; i += 1) expect(JSON.stringify(call(fetchMock, i).body ?? {})).not.toMatch(/orgId/);
  });

  it("assigns, unassigns and lists devices via the EMP.DEVICE.1 routes", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(res(201, { ok: true, created: true }))
      .mockResolvedValueOnce(res(200, { ok: true, sessionsRevoked: 1 }))
      .mockResolvedValueOnce(res(200, { ok: true, assignments: [{ id: "a", employeeId: "e/1", deviceId: "d1", assignedAt: "t" }] }));
    vi.stubGlobal("fetch", fetchMock);
    await assignEmployeeDevice("e/1", "d1");
    expect(await unassignEmployeeDevice("e/1", "d1")).toEqual({ sessionsRevoked: 1 });
    expect(await listEmployeeDevices("e/1")).toHaveLength(1);
    expect(call(fetchMock, 0)).toMatchObject({ init: { method: "PUT" } });
    expect(call(fetchMock, 0).url).toMatch(/\/portal\/devices\/d1\/employees\/e%2F1$/);
    expect(call(fetchMock, 1)).toMatchObject({ init: { method: "DELETE" } });
    expect(call(fetchMock, 2).url).toMatch(/\/portal\/employees\/e%2F1\/devices$/);
  });

  it("pages through all employees", async () => {
    const page = (n: number, s: number) => Array.from({ length: n }, (_, i) => ({ id: `e${s + i}` }));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(res(200, { employees: page(50, 0), total: 51 }))
      .mockResolvedValueOnce(res(200, { employees: page(1, 50), total: 51 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await listPortalEmployees()).toHaveLength(51);
    expect(call(fetchMock, 1).url).toMatch(/limit=50&offset=50$/);
  });

  it("surfaces Cloud error codes and clears the token on 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => res(403, { ok: false, code: "NOT_ORG_OWNER", message: "x" })));
    const forbidden = await listPortalEmployees().catch((e) => e);
    expect(forbidden).toBeInstanceOf(PortalEmployeeApiError);
    expect(forbidden).toMatchObject({ code: "NOT_ORG_OWNER", httpStatus: 403 });

    vi.stubGlobal("fetch", vi.fn(async () => res(401, {})));
    expect(await listPortalEmployees().catch((e) => e)).toMatchObject({ code: "UNAUTHORIZED" });
    expect(auth.clearPortalToken).toHaveBeenCalled();

    vi.stubGlobal("fetch", vi.fn(async () => res(404, { message: "Route GET:/portal/employees not found" })));
    expect(await listPortalEmployees().catch((e) => e)).toMatchObject({ code: "SERVICE_UNAVAILABLE" });

    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    expect(await listPortalEmployees().catch((e) => e)).toMatchObject({ code: "NETWORK", httpStatus: 0 });
  });

  it("does not call the API without a portal session", async () => {
    auth.getStoredPortalToken.mockReturnValueOnce(null as unknown as string);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await listPortalEmployees().catch((e) => e)).toMatchObject({ code: "UNAUTHORIZED" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
