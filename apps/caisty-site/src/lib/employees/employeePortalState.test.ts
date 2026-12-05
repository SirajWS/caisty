import { describe, expect, it } from "vitest";

import {
  buildEmployeeRows,
  diffDeviceSelection,
  employeeErrorKey,
  employeePageAccess,
  isAssignableDevice,
  validateEmployeeForm,
  validatePin,
} from "./employeePortalState";
import { PortalEmployeeApiError, type PortalEmployee } from "./portalEmployeeApi";
import type { PortalDeviceManagementDevice } from "../devices/portalDeviceApi";
import { portalAr, portalDe, portalEn, portalFr } from "../translations/portal";

const err = (code: string, httpStatus = 400) => new PortalEmployeeApiError({ message: "m", code, httpStatus });

function device(id: string, lifecycleStatus: string, licenseId: string | null = "lic"): PortalDeviceManagementDevice {
  return {
    id,
    name: `Till ${id}`,
    type: "pos",
    lifecycleStatus,
    connectivityStatus: "online",
    licenseId,
    pendingLicenseId: null,
    licensePlan: "pro",
    fingerprintMasked: null,
    appVersion: null,
    createdAt: "t",
    approvedAt: null,
    blockedAt: null,
    rejectedAt: null,
    releasedAt: null,
    allowedActions: [],
  };
}

function employee(id: string, name: string, status: "active" | "inactive", hasPin = true): PortalEmployee {
  return {
    id,
    displayName: name,
    role: "CASHIER",
    status,
    createdAt: "t",
    updatedAt: "t",
    deactivatedAt: null,
    credential: { hasPin, rotatedAt: null, revokedAt: null },
  };
}

describe("EMP.PORTAL.1b form validation", () => {
  const base = { mode: "create" as const, displayName: "Ada", role: "CASHIER", pin: "4821", pinConfirm: "4821" };

  it("accepts a valid create form and checks name, role and PIN", () => {
    expect(validateEmployeeForm(base)).toBeNull();
    expect(validateEmployeeForm({ ...base, displayName: "   " })).toBe("errorNameRequired");
    expect(validateEmployeeForm({ ...base, displayName: "x".repeat(81) })).toBe("errorNameTooLong");
    expect(validateEmployeeForm({ ...base, role: "OWNER" })).toBe("errorRoleInvalid");
    expect(validateEmployeeForm({ ...base, pin: "12", pinConfirm: "12" })).toBe("errorPinFormat");
    expect(validateEmployeeForm({ ...base, pinConfirm: "4822" })).toBe("errorPinMismatch");
  });

  it("supports all three roles and does not require a PIN when editing", () => {
    for (const role of ["CASHIER", "MANAGER", "ADMIN"]) {
      expect(validateEmployeeForm({ ...base, role })).toBeNull();
    }
    expect(validateEmployeeForm({ ...base, mode: "edit", pin: "", pinConfirm: "" })).toBeNull();
  });

  it("EMP.PIN.1: PIN rules match the Cloud policy (exactly 4 digits)", () => {
    expect(validatePin("1234", "1234")).toBeNull();
    expect(validatePin("0000", "0000")).toBeNull();
    for (const bad of ["123", "12345", "12345678", "123456789", "12a4", " 1234", ""]) {
      expect(validatePin(bad, bad), bad).toBe("errorPinFormat");
    }
  });
});

describe("EMP.PORTAL.1b error mapping", () => {
  it("maps owner, availability and business errors to translation keys", () => {
    expect(employeeErrorKey(err("NOT_ORG_OWNER", 403))).toBe("errorOwnerOnly");
    expect(employeeErrorKey(err("OWNER_REQUIRED", 403))).toBe("errorOwnerOnly");
    expect(employeeErrorKey(err("OWNER_UNASSIGNED", 403))).toBe("errorOwnerUnassigned");
    expect(employeeErrorKey(err("OWNERSHIP_UNAVAILABLE", 503))).toBe("errorUnavailable");
    expect(employeeErrorKey(err("SERVICE_UNAVAILABLE", 404))).toBe("errorUnavailable");
    expect(employeeErrorKey(err("DISPLAY_NAME_CONFLICT", 409))).toBe("errorNameConflict");
    expect(employeeErrorKey(err("LAST_ADMIN_PROTECTED", 409))).toBe("errorLastAdmin");
    expect(employeeErrorKey(err("DEVICE_NOT_ASSIGNABLE", 409))).toBe("errorDeviceNotAssignable");
    expect(employeeErrorKey(err("SOMETHING_NEW", 403))).toBe("errorOwnerOnly");
    expect(employeeErrorKey(err("SOMETHING_NEW", 500))).toBe("errorUnavailable");
    expect(employeeErrorKey(new Error("raw server text"))).toBe("errorGeneric");
  });

  it("page access reflects owner-only / unassigned / unavailable", () => {
    expect(employeePageAccess(err("NOT_ORG_OWNER", 403))).toBe("owner_only");
    expect(employeePageAccess(err("OWNER_UNASSIGNED", 403))).toBe("owner_unassigned");
    expect(employeePageAccess(err("OWNERSHIP_UNAVAILABLE", 503))).toBe("unavailable");
    expect(employeePageAccess(err("NETWORK", 0))).toBe("error");
  });

  it("every mapped key exists in all four languages", () => {
    const keys = [
      "errorSessionExpired", "errorNetwork", "errorOwnerOnly", "errorOwnerUnassigned", "errorUnavailable",
      "errorNameConflict", "errorNameInvalid", "errorPinFormat", "errorRoleInvalid", "errorLastAdmin",
      "errorNotFound", "errorEmployeeInactive", "errorDeviceNotAssignable", "errorGeneric",
      "errorNameRequired", "errorNameTooLong", "errorPinMismatch",
      "errorPermissionsInvalid", "errorPermissionNotAllowed",
    ];
    for (const t of [portalEn, portalDe, portalFr, portalAr]) {
      for (const k of keys) expect((t.employees as unknown as Record<string, unknown>)[k], k).toBeTruthy();
    }
  });
});

describe("EMP.PORTAL.1b rows and device selection", () => {
  const devices = [device("d1", "active"), device("d2", "blocked"), device("d3", "active", null), device("d4", "pending_approval")];

  it("only active licensed devices are assignable", () => {
    expect(devices.filter(isAssignableDevice).map((d) => d.id)).toEqual(["d1"]);
  });

  it("builds rows: active first, PIN only as set/not set, device chips with usability", () => {
    const rows = buildEmployeeRows({
      employees: [employee("e2", "Zed", "inactive"), employee("e1", "Bob", "active", false), employee("e3", "Ann", "active")],
      assignments: { e3: [{ id: "a", employeeId: "e3", deviceId: "d1", assignedAt: "t" }, { id: "b", employeeId: "e3", deviceId: "d2", assignedAt: "t" }], e1: [] },
      devices,
      unnamedDevice: "Unnamed",
    });
    expect(rows.map((r) => r.displayName)).toEqual(["Ann", "Bob", "Zed"]);
    expect(rows[0].devices).toEqual([
      { deviceId: "d1", name: "Till d1", usable: true },
      { deviceId: "d2", name: "Till d2", usable: false },
    ]);
    expect(rows[1]).toMatchObject({ hasPin: false, devices: [] });
    expect(rows[2]).toMatchObject({ active: false, devices: null });
    expect(JSON.stringify(rows)).not.toMatch(/pinHash|"pin"/i);
  });

  it("diffs device selections", () => {
    expect(diffDeviceSelection(["d1", "d2"], ["d2", "d3"])).toEqual({ assign: ["d3"], unassign: ["d1"] });
    expect(diffDeviceSelection(["d1"], ["d1"])).toEqual({ assign: [], unassign: [] });
  });
});
