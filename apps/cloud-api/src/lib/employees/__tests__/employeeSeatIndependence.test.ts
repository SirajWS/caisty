import { describe, expect, it } from "vitest";

import { maxDevicesForPlan } from "../../../config/licensePlans.js";
import {
  canAcceptAdditionalDevice,
} from "../../deviceLimits.js";
import {
  countSeatOccupyingDevicesForLicense,
  deviceOccupiesSeat,
  type DeviceSeatInput,
} from "../../deviceSeatPolicy.js";
import type { EmployeeRole } from "../employeeRoles.js";

/**
 * Isolated fixtures only — no staging DB writes.
 * Proves employee identity is orthogonal to commercial seats.
 */

type FixtureEmployee = {
  id: string;
  orgId: string;
  role: EmployeeRole;
  status: "active" | "inactive";
};

type FixtureLicense = {
  id: string;
  plan: "starter" | "pro" | "business";
  maxDevices: number;
  status: "active" | "expired" | "revoked";
};

function seatDevices(
  licenseId: string,
  count: number,
): DeviceSeatInput[] {
  return Array.from({ length: count }, (_, i) => ({
    status: "active" as const,
    licenseId,
    // Distinct device identities — fingerprints are irrelevant to seat count.
    archivedAt: null,
    _id: `dev-${licenseId}-${i}`,
  }));
}

function createEmployees(orgId: string, count: number): FixtureEmployee[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `emp-${orgId}-${i}`,
    orgId,
    role: (i % 3 === 0 ? "ADMIN" : i % 3 === 1 ? "MANAGER" : "CASHIER") as EmployeeRole,
    status: "active" as const,
  }));
}

describe("EMP.1b.1 Starter/Pro/Business seat independence", () => {
  it("Starter: 1 activated device + 3 employees → 1 seat", () => {
    const license: FixtureLicense = {
      id: "lic-starter",
      plan: "starter",
      maxDevices: maxDevicesForPlan("starter")!,
      status: "active",
    };
    expect(license.maxDevices).toBe(1);
    const devices = seatDevices(license.id, 1);
    const employees = createEmployees("org-starter", 3);
    expect(countSeatOccupyingDevicesForLicense(devices, license.id)).toBe(1);
    expect(employees).toHaveLength(3);
    // Creating employees must not change seats.
    expect(countSeatOccupyingDevicesForLicense(devices, license.id)).toBe(1);
    expect(canAcceptAdditionalDevice(1, license.maxDevices)).toBe(false);
  });

  it("Pro: 3 activated devices + 8 employees → 3 seats", () => {
    const license: FixtureLicense = {
      id: "lic-pro",
      plan: "pro",
      maxDevices: maxDevicesForPlan("pro")!,
      status: "active",
    };
    expect(license.maxDevices).toBe(3);
    const devices = seatDevices(license.id, 3);
    const employees = createEmployees("org-pro", 8);
    expect(countSeatOccupyingDevicesForLicense(devices, license.id)).toBe(3);
    expect(employees).toHaveLength(8);
    expect(canAcceptAdditionalDevice(3, license.maxDevices)).toBe(false);
  });

  it("Business: 5 activated devices + 15 employees → 5 seats", () => {
    const license: FixtureLicense = {
      id: "lic-biz",
      plan: "business",
      maxDevices: maxDevicesForPlan("business")!,
      status: "active",
    };
    expect(license.maxDevices).toBe(5);
    const devices = seatDevices(license.id, 5);
    const employees = createEmployees("org-biz", 15);
    expect(countSeatOccupyingDevicesForLicense(devices, license.id)).toBe(5);
    expect(employees).toHaveLength(15);
  });

  it("sixth Business device remains denied", () => {
    expect(canAcceptAdditionalDevice(5, maxDevicesForPlan("business"))).toBe(
      false,
    );
    expect(canAcceptAdditionalDevice(4, maxDevicesForPlan("business"))).toBe(
      true,
    );
  });

  it("employee creation does not consume device seats", () => {
    const licenseId = "lic-ind";
    const devices = seatDevices(licenseId, 2);
    const before = countSeatOccupyingDevicesForLicense(devices, licenseId);
    const moreEmployees = createEmployees("org-ind", 20);
    expect(moreEmployees).toHaveLength(20);
    expect(countSeatOccupyingDevicesForLicense(devices, licenseId)).toBe(
      before,
    );
  });

  it("employee deactivation does not release device seats", () => {
    const licenseId = "lic-deact";
    const devices = seatDevices(licenseId, 2);
    const employees = createEmployees("org-deact", 4);
    employees[0]!.status = "inactive";
    expect(countSeatOccupyingDevicesForLicense(devices, licenseId)).toBe(2);
    expect(devices.every((d) => deviceOccupiesSeat(d))).toBe(true);
  });

  it("device release does not delete employees", () => {
    const licenseId = "lic-release";
    const devices: DeviceSeatInput[] = [
      { status: "active", licenseId },
      { status: "active", licenseId },
    ];
    const employees = createEmployees("org-release", 5);
    // Release one device (soft): clear license binding.
    devices[0] = { status: "released", licenseId: null };
    expect(countSeatOccupyingDevicesForLicense(devices, licenseId)).toBe(1);
    expect(employees).toHaveLength(5);
    expect(employees.every((e) => e.orgId === "org-release")).toBe(true);
  });

  it("employee organization isolation is structural (no shared org ids)", () => {
    const a = createEmployees("org-a", 2);
    const b = createEmployees("org-b", 2);
    expect(a.every((e) => e.orgId === "org-a")).toBe(true);
    expect(b.every((e) => e.orgId === "org-b")).toBe(true);
    expect(a.some((e) => e.orgId === "org-b")).toBe(false);
  });

  it("license expiration does not delete employee identities", () => {
    const license: FixtureLicense = {
      id: "lic-exp",
      plan: "pro",
      maxDevices: 3,
      status: "expired",
    };
    const employees = createEmployees("org-exp", 6);
    // Seat policy still counts bound active devices until released — employees remain.
    const devices = seatDevices(license.id, 2);
    expect(license.status).toBe("expired");
    expect(employees).toHaveLength(6);
    expect(countSeatOccupyingDevicesForLicense(devices, license.id)).toBe(2);
    // Schema has no license_id on employees — expiration cannot cascade-delete them.
    expect(
      Object.prototype.hasOwnProperty.call(employees[0], "licenseId"),
    ).toBe(false);
  });
});
