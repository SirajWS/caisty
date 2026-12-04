/**
 * EMP.DEVICE.2 — device rename service (injected store; no database).
 */

import { describe, expect, it, vi } from "vitest";

import {
  DEVICE_NAME_MAX_LENGTH,
  renameOrgDevice,
  validateDeviceName,
  type DeviceRenameDeps,
  type DeviceRenameRow,
} from "../deviceRenameService.js";
import { isPublicUnauthenticatedRoute } from "../platformAdminAuth.js";

const ORG = "org-1";
const DEV = "7cb91eac-151d-4a77-9002-c7cbc7cb261e";
const OTHER_DEV = "b8dfe17d-b1d9-4418-86ad-1a6862f0ee85";

function row(overrides: Partial<DeviceRenameRow> = {}): DeviceRenameRow {
  return {
    id: DEV,
    orgId: ORG,
    name: "desktop",
    status: "active",
    stationCode: "K20",
    licenseId: "lic-1",
    pendingLicenseId: null,
    archivedAt: null,
    ...overrides,
  };
}

function store(initial: DeviceRenameRow | null) {
  let current = initial ? { ...initial } : null;
  const updates: { deviceId: string; orgId: string; name: string }[] = [];
  const events: unknown[] = [];
  const deps: DeviceRenameDeps = {
    findDevice: vi.fn(async (id) => (current && current.id === id ? { ...current } : null)),
    updateName: vi.fn(async (input) => {
      updates.push(input);
      if (!current || current.id !== input.deviceId || current.orgId !== input.orgId) return null;
      // Only the name may change — everything else is carried over untouched.
      current = { ...current, name: input.name };
      return { ...current };
    }),
    recordRenamed: vi.fn(async (input) => {
      events.push(input);
    }),
  };
  return { deps, updates, events, get current() { return current; } };
}

const owner = { actorType: "merchant_owner" as const, orgId: ORG, customerId: "c1" };

describe("EMP.DEVICE.2 validateDeviceName", () => {
  it("trims and collapses whitespace, keeps Unicode", () => {
    expect(validateDeviceName("  Restaurant –   Caisse principale ")).toEqual({
      ok: true,
      name: "Restaurant – Caisse principale",
    });
    expect(validateDeviceName("الكاشير الرئيسي")).toEqual({ ok: true, name: "الكاشير الرئيسي" });
  });

  it("rejects empty, non-string, oversized and markup/control input", () => {
    expect(validateDeviceName("   ")).toEqual({ ok: false, reason: "empty" });
    expect(validateDeviceName(42)).toEqual({ ok: false, reason: "empty" });
    expect(validateDeviceName("x".repeat(DEVICE_NAME_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(validateDeviceName("x".repeat(DEVICE_NAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "too_long",
    });
    expect(validateDeviceName("x".repeat(5000))).toEqual({ ok: false, reason: "too_long" });
    expect(validateDeviceName("<script>")).toEqual({ ok: false, reason: "invalid_chars" });
    expect(validateDeviceName("Kasse\u0000")).toEqual({ ok: false, reason: "invalid_chars" });
  });
});

describe("EMP.DEVICE.2 renameOrgDevice", () => {
  it("renames only the name and keeps id, station code and license binding", async () => {
    const s = store(row());
    const result = await renameOrgDevice(
      { actor: owner, deviceId: DEV, name: "Restaurant – Caisse principale" },
      s.deps,
    );
    expect(result).toEqual({
      ok: true,
      changed: true,
      device: { id: DEV, name: "Restaurant – Caisse principale", stationCode: "K20" },
    });
    expect(s.updates).toEqual([{ deviceId: DEV, orgId: ORG, name: "Restaurant – Caisse principale" }]);
    expect(s.current).toEqual(row({ name: "Restaurant – Caisse principale" }));
    expect(s.events).toEqual([
      {
        orgId: ORG,
        licenseId: "lic-1",
        deviceId: DEV,
        previousName: "desktop",
        name: "Restaurant – Caisse principale",
        actorType: "merchant_owner",
        actorId: "c1",
      },
    ]);
  });

  it("is a no-op when the name is unchanged", async () => {
    const s = store(row());
    const result = await renameOrgDevice({ actor: owner, deviceId: DEV, name: " desktop " }, s.deps);
    expect(result).toMatchObject({ ok: true, changed: false });
    expect(s.updates).toHaveLength(0);
    expect(s.events).toHaveLength(0);
  });

  it("treats another organization's device as not found", async () => {
    const s = store(row({ orgId: "org-2" }));
    const result = await renameOrgDevice({ actor: owner, deviceId: DEV, name: "Hijack" }, s.deps);
    expect(result).toMatchObject({ ok: false, statusCode: 404, code: "DEVICE_NOT_FOUND" });
    expect(s.updates).toHaveLength(0);
  });

  it("rejects archived, released and rejected devices", async () => {
    for (const r of [row({ archivedAt: new Date() }), row({ status: "released" }), row({ status: "rejected" })]) {
      const s = store(r);
      const result = await renameOrgDevice({ actor: owner, deviceId: DEV, name: "New" }, s.deps);
      expect(result.ok).toBe(false);
      expect(s.updates).toHaveLength(0);
    }
  });

  it("allows pending and blocked devices", async () => {
    for (const status of ["pending_approval", "blocked"]) {
      const s = store(row({ status, licenseId: null, pendingLicenseId: "lic-p" }));
      const result = await renameOrgDevice({ actor: owner, deviceId: DEV, name: "New" }, s.deps);
      expect(result).toMatchObject({ ok: true, changed: true });
    }
  });

  it("rejects invalid names and malformed ids without touching the store", async () => {
    const s = store(row());
    expect(await renameOrgDevice({ actor: owner, deviceId: DEV, name: "" }, s.deps)).toMatchObject({
      statusCode: 400,
      code: "INVALID_DEVICE_NAME",
      reason: "empty",
    });
    expect(await renameOrgDevice({ actor: owner, deviceId: "not-a-uuid", name: "x" }, s.deps)).toMatchObject({
      statusCode: 404,
    });
    expect(s.deps.findDevice).not.toHaveBeenCalled();
  });

  it("a POS admin may rename only its own device", async () => {
    const s = store(row());
    const admin = { actorType: "employee_admin" as const, orgId: ORG, employeeId: "e1", deviceId: OTHER_DEV };
    expect(await renameOrgDevice({ actor: admin, deviceId: DEV, name: "x" }, s.deps)).toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });
    const own = { ...admin, deviceId: DEV };
    expect(await renameOrgDevice({ actor: own, deviceId: DEV, name: "Bar" }, s.deps)).toMatchObject({
      ok: true,
      device: { name: "Bar", stationCode: "K20" },
    });
    expect(s.events[0]).toMatchObject({ actorType: "employee_admin", actorId: "e1" });
  });
});

describe("EMP.DEVICE.2 route exposure", () => {
  it("POS rename is a device-authenticated route, not a platform-admin route", () => {
    expect(isPublicUnauthenticatedRoute("/pos/device/name", "PUT", "production")).toBe(true);
    expect(isPublicUnauthenticatedRoute("/pos/device/name", "DELETE", "production")).toBe(false);
  });
});
