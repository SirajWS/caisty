import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { DeviceAssignedEmployees } from "./DeviceAssignedEmployees";
import { DeviceLifecycleCard } from "./DeviceLifecycleCard";
import type { DeviceManagementCardView } from "../../lib/devices/deviceManagementTypes";

const labels = {
  title: "Assigned employees",
  loading: "Loading employees…",
  none: "No employees assigned.",
  error: "Could not load.",
  ownerOnly: "Owner only.",
  unavailable: "Not available yet.",
  inactive: "inactive",
  unknown: "Unknown employee",
  roles: { CASHIER: "Cashier", MANAGER: "Manager", ADMIN: "Administrator" },
};

const html = (props: Parameters<typeof DeviceAssignedEmployees>[0]) =>
  renderToStaticMarkup(<DeviceAssignedEmployees {...props} />);

describe("EMP.PORTAL.1a DeviceAssignedEmployees states", () => {
  it("loading", () => {
    expect(html({ access: "loading", state: undefined, labels })).toContain("Loading employees…");
    expect(html({ access: "ok", state: { status: "loading" }, labels })).toContain('aria-busy="true"');
  });

  it("empty", () => {
    expect(html({ access: "ok", state: { status: "ready", employees: [] }, labels })).toContain(
      "No employees assigned.",
    );
  });

  it("error, owner-only and unavailable", () => {
    expect(html({ access: "ok", state: { status: "error" }, labels })).toContain('role="alert"');
    expect(html({ access: "owner_only", state: undefined, labels })).toContain("Owner only.");
    expect(html({ access: "unavailable", state: undefined, labels })).toContain("Not available yet.");
  });

  it("lists employees with role, inactive marker and bidi isolation", () => {
    const out = html({
      access: "ok",
      state: {
        status: "ready",
        employees: [
          { employeeId: "e1", displayName: "أحمد", role: "CASHIER", active: true, assignedAt: "t" },
          { employeeId: "e2", displayName: null, role: null, active: false, assignedAt: "t" },
        ],
      },
      labels,
    });
    expect(out).toContain("<bdi>أحمد</bdi>");
    expect(out).toContain("Cashier");
    expect(out).toContain("Unknown employee");
    expect(out).toContain("inactive");
  });
});

describe("EMP.PORTAL.1a DeviceLifecycleCard", () => {
  const device: DeviceManagementCardView = {
    id: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Till 1",
    stationCode: "K19",
    canRename: true,
    lifecycleStatus: "active",
    lifecycleLabel: "Active",
    lifecycleBadgeClass: "x",
    connectivityLabel: "Online",
    typeLabel: "POS",
    createdAtLabel: "—",
    lastContactLabel: "Online",
    fingerprintMasked: null,
    appVersion: "1.0.0",
    licensePlan: "Pro",
    shortId: "11111111",
    fullId: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    licenseState: "bound",
    statusDescription: "Ready",
    allowedActions: ["block", "release"],
    isHistorical: false,
  };
  const cardLabels = {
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
    approveDisabled: "No seats",
    identifier: "Device ID",
    notLicensed: "Not linked to a license",
    licensePending: "pending",
  };

  it("shows identifier, license association, existing actions and the assignments slot", () => {
    const out = renderToStaticMarkup(
      <DeviceLifecycleCard
        device={device}
        labels={cardLabels}
        busy={false}
        anyActionBusy={false}
        canApprove
        onAction={() => {}}
      >
        <p>slot-content</p>
      </DeviceLifecycleCard>,
    );
    expect(out).toContain("Device ID");
    expect(out).toContain(`title="${device.fullId}"`);
    expect(out).toContain("Pro");
    expect(out).toContain("slot-content");
    expect(out).toContain("Block");
    expect(out).toContain("Release");
  });

  it("marks unlicensed devices", () => {
    const out = renderToStaticMarkup(
      <DeviceLifecycleCard
        device={{ ...device, licenseState: "none" }}
        labels={cardLabels}
        busy={false}
        anyActionBusy={false}
        canApprove
        onAction={() => {}}
      />,
    );
    expect(out).toContain("Not linked to a license");
  });
});
