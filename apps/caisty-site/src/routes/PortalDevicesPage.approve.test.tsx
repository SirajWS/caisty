// @vitest-environment jsdom
// CORE1.PARALLEL.1 Test 1 — device approval dialog (DEVICE.SEATS.DISPLAY.1), rendered with real React in
// jsdom: the real page and the real usePortalDeviceManagement hook; only the HTTP layer is mocked.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PortalDeviceManagementDevice,
  PortalDeviceManagementResponse,
} from "../lib/devices/portalDeviceApi";

const api = vi.hoisted(() => ({
  data: null as unknown,
  approveCalls: [] as string[],
}));

vi.mock("./PortalLayout", () => ({ usePortalOutlet: () => ({ customer: { id: "c1" } }) }));
vi.mock("../lib/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../lib/LanguageContext", () => ({ useLanguage: () => ({ language: "en" }) }));
vi.mock("../lib/devices/useDeviceEmployeeAssignments", () => ({
  useDeviceEmployeeAssignments: () => ({ access: "owner", byDevice: {} }),
}));
vi.mock("../lib/devices/portalDeviceApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/devices/portalDeviceApi")>();
  return {
    ...actual,
    fetchPortalDeviceManagement: vi.fn(async () => structuredClone(api.data)),
    runPortalDeviceAction: vi.fn(async (deviceId: string, action: string) => {
      if (action !== "approve") throw new Error(`unexpected action ${action}`);
      api.approveCalls.push(deviceId);
      // Server side of the approval: the pending device becomes active and takes a seat.
      const data = api.data as PortalDeviceManagementResponse;
      const dev = data.devices.find((x) => x.id === deviceId)!;
      Object.assign(dev, { lifecycleStatus: "active", stationCode: "K03", allowedActions: ["block", "release"] });
      Object.assign(data.summary, { usedSeats: 2, activeCount: 2, pendingCount: 0, remainingSeats: 1 });
      return { ok: true, device: dev, seatSummary: { used: 2, maxDevices: 3, remainingSeats: 1 } };
    }),
  };
});

import { MemoryRouter } from "react-router-dom";
import PortalDevicesPage from "./PortalDevicesPage";

function device(over: Partial<PortalDeviceManagementDevice>): PortalDeviceManagementDevice {
  return {
    id: "d",
    name: "Till",
    type: "pos",
    lifecycleStatus: "active",
    connectivityStatus: "offline",
    licenseId: "lic",
    pendingLicenseId: null,
    licensePlan: "pro",
    fingerprintMasked: null,
    appVersion: null,
    createdAt: "2026-12-08T09:00:00.000Z",
    approvedAt: null,
    blockedAt: null,
    rejectedAt: null,
    releasedAt: null,
    allowedActions: [],
    ...over,
  } as PortalDeviceManagementDevice;
}

function qaUsaBeforeApproval(): PortalDeviceManagementResponse {
  return {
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
      releasedCount: 1,
      remainingSeats: 2,
      overLimit: false,
    },
    devices: [
      device({ id: "k01", name: "IA1 Harness US", stationCode: "K01", allowedActions: ["block", "release"] }),
      device({ id: "k02", name: "Kasse", stationCode: "K02", lifecycleStatus: "released", licenseId: null }),
      device({
        id: "pend",
        name: "CORE1 Seat Test US",
        stationCode: null,
        lifecycleStatus: "pending_approval",
        licenseId: null,
        pendingLicenseId: "lic",
        allowedActions: ["approve", "reject"],
      }),
    ],
  } as unknown as PortalDeviceManagementResponse;
}

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
};
const buttons = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll("button")].filter((b) => b.textContent?.trim() === label);

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  api.data = qaUsaBeforeApproval();
  api.approveCalls = [];
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter><PortalDevicesPage /></MemoryRouter>); });
  await flush();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

describe("CORE1 Test 1 — device approval dialog (rendered UI)", () => {
  it("shows 1 of 3 occupied before, announces 2 of 3 · 1 available, sends one approve and toasts 2 of 3 · 1 available", async () => {
    const card = [...host.querySelectorAll('[data-testid="device-card-label"]')]
      .find((n) => n.textContent?.includes("CORE1 Seat Test US"))!
      .closest("article, li, section, div.devices-lifecycle-card") as HTMLElement;
    expect(card).toBeTruthy();

    const approve = buttons(document.body, "Approve device").find((b) => card.contains(b))!;
    expect(approve).toBeTruthy();
    await act(async () => { approve.click(); });

    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog).toBeTruthy();
    const notice = dialog.querySelector('[role="note"]')!.textContent!;
    expect(notice).toBe("Currently 1 of 3 seats occupied. After approval: 2 of 3 occupied · 1 available.");
    expect(notice).not.toContain("2 available");
    expect(api.approveCalls).toEqual([]); // opening the dialog sends nothing

    await act(async () => { buttons(dialog, "Approve device")[0].click(); });
    await flush();

    expect(api.approveCalls).toEqual(["pend"]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    const toast = host.querySelector(".devices-action-toast")!.textContent!;
    expect(toast).toContain("2 of 3 seats occupied · 1 available");
    expect(toast).not.toContain("2 available");
    expect(host.textContent).toContain("K03");
  });

  it("cancel closes the dialog without sending an approval", async () => {
    await act(async () => { buttons(document.body, "Approve device")[0].click(); });
    const dialog = document.querySelector('[role="alertdialog"]')!;
    const cancel = [...dialog.querySelectorAll("button")].find((b) => b.textContent?.trim() !== "Approve device")!;
    await act(async () => { cancel.click(); });
    await flush();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(api.approveCalls).toEqual([]);
  });
});
