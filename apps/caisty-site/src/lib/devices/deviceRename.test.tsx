import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const auth = vi.hoisted(() => ({
  getStoredPortalToken: vi.fn(() => "portal-jwt"),
  clearPortalToken: vi.fn(),
}));
vi.mock("../portalApi", () => auth);

import {
  DEVICE_NAME_MAX,
  deviceDisplayLabel,
  deviceRenameErrorKey,
  normalizeDeviceNameInput,
  validateDeviceNameInput,
} from "./deviceDisplayName";
import { deriveDeviceManagementState } from "./deriveDeviceManagementState";
import {
  PortalDeviceApiError,
  renamePortalDevice,
  type PortalDeviceManagementDevice,
  type PortalDeviceManagementResponse,
} from "./portalDeviceApi";
import { DeviceLifecycleCard } from "../../components/devices/DeviceLifecycleCard";
import { EmployeeDevicesDialog } from "../../components/employees/EmployeeDialogs";
import { buildEmployeeRows } from "../employees/employeePortalState";
import { portalAr, portalDe, portalEn, portalFr } from "../translations/portal";

function device(
  id: string,
  lifecycleStatus: string,
  overrides: Partial<PortalDeviceManagementDevice> = {},
): PortalDeviceManagementDevice {
  return {
    id,
    name: `Till ${id}`,
    stationCode: null,
    type: "pos",
    lifecycleStatus,
    connectivityStatus: "online",
    licenseId: "lic",
    pendingLicenseId: null,
    licensePlan: "pro",
    fingerprintMasked: null,
    appVersion: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    approvedAt: null,
    blockedAt: null,
    rejectedAt: null,
    releasedAt: null,
    allowedActions: [],
    ...overrides,
  };
}

function response(devices: PortalDeviceManagementDevice[]): PortalDeviceManagementResponse {
  return {
    ok: true,
    summary: {
      plan: "pro",
      maxDevices: 5,
      unlimitedDevices: false,
      usedSeats: 1,
      activeCount: 1,
      blockedCount: 0,
      pendingCount: 0,
      rejectedCount: 0,
      releasedCount: 0,
      remainingSeats: 4,
      overLimit: false,
    },
    devices,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EMP.DEVICE.2 device label and name rules", () => {
  it("shows the Cloud name together with the station identifier", () => {
    expect(deviceDisplayLabel("Restaurant – Caisse principale", "K20", "Device")).toBe(
      "K20 — Restaurant – Caisse principale",
    );
    expect(deviceDisplayLabel("desktop", null, "Device")).toBe("desktop");
    expect(deviceDisplayLabel("  ", "K19", "Device")).toBe("K19 — Device");
  });

  it("mirrors the Cloud name policy", () => {
    expect(normalizeDeviceNameInput("  Bar   1 ")).toBe("Bar 1");
    expect(validateDeviceNameInput("Bar 1")).toBeNull();
    expect(validateDeviceNameInput("   ")).toBe("renameErrorEmpty");
    expect(validateDeviceNameInput("x".repeat(DEVICE_NAME_MAX + 1))).toBe("renameErrorTooLong");
    expect(validateDeviceNameInput("<b>")).toBe("renameErrorInvalid");
    expect(deviceRenameErrorKey("NOT_ORG_OWNER")).toBe("renameErrorOwnerOnly");
    expect(deviceRenameErrorKey("INVALID_DEVICE_NAME")).toBe("renameErrorInvalid");
    expect(deviceRenameErrorKey("DEVICE_NOT_RENAMEABLE")).toBe("renameErrorNotRenameable");
    expect(deviceRenameErrorKey("SOMETHING")).toBeNull();
  });
});

describe("EMP.DEVICE.2 rename API client", () => {
  it("sends only the name via PUT to the owner route", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, changed: true, device: { id: "d1", name: "Bar", stationCode: "K19" } }),
    }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const result = await renamePortalDevice("d1", "Bar");
    expect(result.device).toEqual({ id: "d1", name: "Bar", stationCode: "K19" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/portal\/devices\/d1\/name$/);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ name: "Bar" });
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer portal-jwt");
  });

  it("keeps the Cloud error code for owner-only failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({ ok: false, code: "NOT_ORG_OWNER", message: "Only the owner." }),
      }) as unknown as Response),
    );
    const err = await renamePortalDevice("d1", "Bar").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PortalDeviceApiError);
    expect((err as PortalDeviceApiError).serverCode).toBe("NOT_ORG_OWNER");
  });
});

describe("EMP.DEVICE.2 portal views", () => {
  const labels = {
    type: "Type",
    created: "Created",
    contact: "Contact",
    version: "Version",
    plan: "License",
    fingerprint: "Fingerprint",
    approve: "Approve",
    reject: "Reject",
    block: "Block",
    unblock: "Unblock",
    release: "Release",
    approveDisabled: "x",
    identifier: "Device ID",
    notLicensed: "None",
    licensePending: "pending",
    rename: "Rename",
  };

  it("device list maps station code and which devices can be renamed", () => {
    const state = deriveDeviceManagementState({
      response: response([
        device("d1", "active", { stationCode: "K19", name: "Bar" }),
        device("d2", "released", { stationCode: "K12" }),
      ]),
      locale: "en-US",
      t: portalEn,
    });
    const active = state.devices.find((c) => c.id === "d1")!;
    const released = state.devices.find((c) => c.id === "d2")!;
    expect(active).toMatchObject({ name: "Bar", stationCode: "K19", canRename: true });
    expect(released.canRename).toBe(false);

    const card = renderToStaticMarkup(
      <DeviceLifecycleCard
        device={active}
        labels={labels}
        busy={false}
        anyActionBusy={false}
        canApprove
        onAction={() => {}}
        onRename={() => {}}
      />,
    );
    expect(card.replace(/<[^>]+>/g, "")).toContain("K19 — Bar");
    expect(card).toContain(">Rename<");

    const historical = renderToStaticMarkup(
      <DeviceLifecycleCard
        device={released}
        labels={labels}
        busy={false}
        anyActionBusy={false}
        canApprove
        onAction={() => {}}
        onRename={() => {}}
      />,
    );
    expect(historical).not.toContain(">Rename<");
  });

  it("employee assignment dialog and table show the Cloud name with the station", () => {
    const devices = [device("d1", "active", { name: "Restaurant – Caisse principale", stationCode: "K20" })];
    const dialog = renderToStaticMarkup(
      <EmployeeDevicesDialog
        t={portalEn.employees}
        isLight
        employeeName="Abir"
        employeeActive
        devices={devices}
        assignedDeviceIds={[]}
        busy={false}
        serverError={null}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );
    expect(dialog).toContain("K20 — Restaurant – Caisse principale");

    const rows = buildEmployeeRows({
      employees: [
        {
          id: "e1",
          displayName: "Abir",
          role: "CASHIER",
          status: "active",
          createdAt: "t",
          updatedAt: "t",
          deactivatedAt: null,
          credential: { hasPin: true, rotatedAt: null, revokedAt: null },
        },
      ],
      assignments: { e1: [{ id: "a1", employeeId: "e1", deviceId: "d1", assignedAt: "t" }] },
      devices,
      unnamedDevice: "Device",
    });
    expect(rows[0].devices?.[0].name).toBe("K20 — Restaurant – Caisse principale");
  });

  it("rename texts exist in EN/DE/FR/AR and the description names the station", () => {
    const keys = [
      "actionRename",
      "renameDialogTitle",
      "renameDialogDescription",
      "renameFieldLabel",
      "renameSave",
      "renameSuccess",
      "renameErrorEmpty",
      "renameErrorTooLong",
      "renameErrorInvalid",
      "renameErrorOwnerOnly",
      "renameErrorNotRenameable",
    ] as const;
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      for (const k of keys) expect(t.devices[k], k).toBeTruthy();
      expect(t.devices.renameDialogDescription).toContain("{{station}}");
    }
    for (const k of keys) expect(portalAr.devices[k], k).toMatch(/[؀-ۿ]/);
  });
});
