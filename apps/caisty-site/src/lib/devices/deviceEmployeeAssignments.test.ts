import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../portalApi", () => ({
  getStoredPortalToken: vi.fn(() => "portal-jwt"),
  clearPortalToken: vi.fn(),
}));

import {
  assignmentDeviceIds,
  buildAssignedEmployees,
  classifyAssignmentError,
  fetchDeviceAssignments,
  fetchPortalEmployeeSummaries,
  shortIdentifier,
} from "./deviceEmployeeAssignments";
import { PortalDeviceApiError } from "./portalDeviceApi";
import { deriveDeviceManagementState } from "./deriveDeviceManagementState";
import { portalEn } from "../translations/portal/en";
import { portalDe } from "../translations/portal/de";
import { portalFr } from "../translations/portal/fr";
import { portalAr } from "../translations/portal/ar";

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EMP.PORTAL.1a assignment API client", () => {
  it("reads one device's assignments with the portal token and no orgId", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(200, {
        ok: true,
        deviceId: "d1",
        assignments: [{ id: "a1", employeeId: "e1", deviceId: "d1", assignedAt: "2026-12-01T00:00:00.000Z" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const rows = await fetchDeviceAssignments("d/1");
    expect(rows).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/portal\/devices\/d%2F1\/employees$/);
    expect(url).not.toMatch(/orgId/i);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer portal-jwt");
    expect(init.method).toBe("GET");
  });

  it("pages through the employee list", async () => {
    const page = (n: number, start: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `e${start + i}`,
        displayName: `E${start + i}`,
        role: "CASHIER",
        status: "active",
      }));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { ok: true, employees: page(50, 0), total: 60 }))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true, employees: page(10, 50), total: 60 }));
    vi.stubGlobal("fetch", fetchMock);
    const all = await fetchPortalEmployeeSummaries();
    expect(all).toHaveLength(60);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toMatch(/limit=50&offset=50$/);
  });

  it("classifies owner-only, unavailable and other errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(403, { ok: false, code: "NOT_ORG_OWNER", message: "x" })));
    const forbidden = await fetchDeviceAssignments("d1").catch((e) => e);
    expect(classifyAssignmentError(forbidden)).toBe("owner_only");

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(503, { ok: false, code: "OWNERSHIP_UNAVAILABLE", message: "x" })));
    expect(classifyAssignmentError(await fetchDeviceAssignments("d1").catch((e) => e))).toBe("unavailable");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(404, { message: "Route GET:/portal/devices/d1/employees not found" })),
    );
    expect(classifyAssignmentError(await fetchDeviceAssignments("d1").catch((e) => e))).toBe("unavailable");

    expect(classifyAssignmentError(new PortalDeviceApiError({ message: "x", httpStatus: 0, code: "NETWORK" }))).toBe(
      "error",
    );
    expect(classifyAssignmentError(new Error("boom"))).toBe("error");
  });
});

describe("EMP.PORTAL.1a assignment view model", () => {
  const employees = [
    { id: "e1", displayName: "Zoe", role: "CASHIER", status: "active" },
    { id: "e2", displayName: "Ada", role: "MANAGER", status: "inactive" },
  ];

  it("joins assignments with names, flags inactive / unknown, dedupes and sorts", () => {
    const view = buildAssignedEmployees(
      [
        { id: "a1", employeeId: "e1", deviceId: "d1", assignedAt: "t1" },
        { id: "a2", employeeId: "e2", deviceId: "d1", assignedAt: "t2" },
        { id: "a3", employeeId: "e9", deviceId: "d1", assignedAt: "t3" },
        { id: "a4", employeeId: "e1", deviceId: "d1", assignedAt: "t4" },
      ],
      employees,
    );
    expect(view.map((v) => v.displayName)).toEqual(["Ada", "Zoe", null]);
    expect(view.find((v) => v.employeeId === "e2")!.active).toBe(false);
    expect(view.find((v) => v.employeeId === "e9")).toMatchObject({ role: null, active: false });
  });

  it("only non-historical devices are queried", () => {
    expect(
      assignmentDeviceIds([
        { id: "a", isHistorical: false },
        { id: "b", isHistorical: true },
      ]),
    ).toEqual(["a"]);
  });

  it("shortIdentifier never exposes more than 8 characters", () => {
    expect(shortIdentifier("d0000000-0000-4000-8000-000000000001")).toBe("d0000000");
    expect(shortIdentifier("abc")).toBe("abc");
    expect(shortIdentifier(null)).toBe("");
  });

  it("device cards carry identifier and license association", () => {
    const state = deriveDeviceManagementState({
      response: {
        ok: true,
        summary: {
          plan: "pro",
          maxDevices: 3,
          unlimitedDevices: false,
          usedSeats: 1,
          activeCount: 1,
          blockedCount: 0,
          pendingCount: 1,
          rejectedCount: 0,
          releasedCount: 0,
          remainingSeats: 2,
          overLimit: false,
        },
        devices: [
          {
            id: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            name: "Till 1",
            type: "pos",
            lifecycleStatus: "active",
            connectivityStatus: "online",
            licenseId: "lic-abcdef123456",
            pendingLicenseId: null,
            licensePlan: "pro",
            fingerprintMasked: null,
            appVersion: "1.0.0",
            createdAt: "2026-08-01T10:00:00.000Z",
            approvedAt: "2026-08-01T10:00:00.000Z",
            blockedAt: null,
            rejectedAt: null,
            releasedAt: null,
            allowedActions: ["block", "release"],
          },
          {
            id: "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            name: "Till 2",
            type: "pos",
            lifecycleStatus: "pending_approval",
            connectivityStatus: "never_seen",
            licenseId: null,
            pendingLicenseId: "lic-pending99",
            licensePlan: "pro",
            fingerprintMasked: null,
            appVersion: null,
            createdAt: "2026-08-02T10:00:00.000Z",
            approvedAt: null,
            blockedAt: null,
            rejectedAt: null,
            releasedAt: null,
            allowedActions: ["approve", "reject"],
          },
        ],
      },
      locale: "en-US",
      t: portalEn,
    });
    const active = state.devices.find((c) => c.name === "Till 1")!;
    expect(active).toMatchObject({ shortId: "11111111", licenseState: "bound", licensePlan: "Pro" });
    expect(active.fullId).toBe("11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const pending = state.devices.find((c) => c.name === "Till 2")!;
    expect(pending).toMatchObject({ licenseState: "pending" });
    // Existing policy: no license ids in the view model.
    expect(JSON.stringify(state)).not.toMatch(/lic-abcdef|lic-pending99/);
  });
});

describe("EMP.PORTAL.1a translations (EN/DE/FR/AR)", () => {
  const KEYS = [
    "colIdentifier",
    "notLicensed",
    "licensePendingShort",
    "employeesTitle",
    "employeesLoading",
    "employeesNone",
    "employeesError",
    "employeesOwnerOnly",
    "employeesUnavailable",
    "employeeInactive",
    "employeeUnknown",
    "employeeRoleCashier",
    "employeeRoleManager",
    "employeeRoleAdmin",
  ] as const;

  it("every language defines every key", () => {
    for (const [lang, t] of Object.entries({ en: portalEn, de: portalDe, fr: portalFr, ar: portalAr })) {
      for (const key of KEYS) {
        const value = (t.devices as Record<string, string>)[key];
        expect(typeof value === "string" && value.trim().length > 0, `${lang}.${key}`).toBe(true);
      }
    }
  });

  it("Arabic strings are actually Arabic", () => {
    for (const key of KEYS) {
      expect((portalAr.devices as Record<string, string>)[key], key).toMatch(/[؀-ۿ]/);
    }
    expect(portalAr.layout.navDevices).toBe("الأجهزة");
  });
});
