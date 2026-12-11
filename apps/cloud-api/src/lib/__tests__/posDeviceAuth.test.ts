import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => {
  const mockSelect = vi.fn();
  return { mockSelect, findDeviceById: vi.fn() };
});

vi.mock("../../db/client.js", () => ({
  db: {
    select: mocks.mockSelect,
  },
}));

vi.mock("../deviceLifecycleService.js", () => ({
  findDeviceById: (...args: unknown[]) => mocks.findDeviceById(...args),
  DEVICE_RELEASED_STATUS: "released",
}));

import {
  authenticateDeviceHeartbeat,
  authenticatePosDevice,
  formatPosDeviceAuthFailure,
} from "../posDeviceAuth.js";
import { DEVICE_STATUS } from "../deviceAccessPolicy.js";

function chainSelect(rows: unknown[]) {
  const chain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(rows),
  };
  mocks.mockSelect.mockReturnValue(chain);
  return chain;
}

const activeDevice = {
  id: "dev-1",
  orgId: "org-1",
  customerId: "cust-1",
  status: DEVICE_STATUS.ACTIVE,
  licenseId: "lic-1",
  name: "Till",
  type: "pos",
  fingerprint: null,
};

const license = {
  id: "lic-1",
  orgId: "org-1",
  customerId: "cust-1",
  key: "KEY-1",
  status: "active",
  plan: "starter",
  maxDevices: 1,
  validFrom: new Date("2020-01-01"),
  validUntil: new Date("2099-01-01"),
  createdAt: new Date(),
  updatedAt: new Date(),
  subscriptionId: null,
};

describe("authenticatePosDevice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows active device with matching license and org", async () => {
    mocks.findDeviceById.mockResolvedValue(activeDevice);
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.context.deviceId).toBe("dev-1");
    }
  });

  it.each(["active", "expired"])("restricts expired %s licences to history and completed sync on the bound device", async (status) => {
    const input = { deviceId: activeDevice.id, licenseKey: license.key };
    mocks.findDeviceById.mockResolvedValue(activeDevice);
    chainSelect([{ ...license, status, validUntil: new Date(0) }]);
    expect(await authenticatePosDevice(input)).toMatchObject({ ok: false, error: "license_expired" });
    expect(await authenticatePosDevice({ ...input, allowExpired: true })).toMatchObject({ ok: true, context: { orgId: activeDevice.orgId } });
    mocks.findDeviceById.mockResolvedValue({ ...activeDevice, orgId: "another-org" });
    expect(await authenticatePosDevice({ ...input, allowExpired: true })).toMatchObject({ ok: false, code: "DEVICE_ORG_MISMATCH" });
    mocks.findDeviceById.mockResolvedValue({ ...activeDevice, status: "released" });
    expect(await authenticatePosDevice({ ...input, allowExpired: true })).toMatchObject({ ok: false, code: "DEVICE_RELEASED" });
  });

  it("denies pending_approval", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      status: DEVICE_STATUS.PENDING_APPROVAL,
      licenseId: null,
      pendingLicenseId: "lic-1",
    });
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_PENDING_APPROVAL");
    }
  });

  it("denies released device", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      status: "released",
      licenseId: null,
    });
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_RELEASED");
    }
  });

  it("denies license mismatch", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      licenseId: "lic-other",
    });
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_LICENSE_MISMATCH");
    }
  });

  it("denies org mismatch", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      orgId: "org-other",
    });
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_ORG_MISMATCH");
    }
  });
});

describe("missing org context", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns DEVICE_ORG_MISMATCH when device org is empty", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      orgId: "",
    });
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_ORG_MISMATCH");
    }
  });
});

describe("authenticateDeviceHeartbeat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("denies pending without upgrading status", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      status: DEVICE_STATUS.PENDING_APPROVAL,
      licenseId: null,
    });

    const result = await authenticateDeviceHeartbeat("dev-1");

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_PENDING_APPROVAL");
    }
  });

  it("allows active device via bound license with its current key", async () => {
    mocks.findDeviceById.mockResolvedValue(activeDevice);
    chainSelect([license]);

    const result = await authenticateDeviceHeartbeat("dev-1", " KEY-1 ");

    expect(result.ok).toBe(true);
  });

  // LICENSE.RECOVERY.1a
  it("requires the licence key for an active device (no refresh, no device state)", async () => {
    mocks.findDeviceById.mockResolvedValue(activeDevice);
    chainSelect([license]);

    for (const key of [undefined, null, "", "   "]) {
      const result = await authenticateDeviceHeartbeat("dev-1", key);
      expect(result).toEqual({ ok: false, error: "license_key_required", statusCode: 401 });
    }
    expect(mocks.mockSelect).not.toHaveBeenCalled();
  });

  it("rejects a rotated, wrong or foreign key for an active device", async () => {
    mocks.findDeviceById.mockResolvedValue(activeDevice);
    chainSelect([license]);

    for (const key of ["KEY-OLD", "KEY-1X", "key-1", "OTHER-LICENSE-KEY"]) {
      const result = await authenticateDeviceHeartbeat("dev-1", key);
      expect(result).toEqual({ ok: false, error: "invalid_license", statusCode: 403 });
    }
  });

  it("still reports pending/released/rejected state without a key (no write path)", async () => {
    for (const [status, code] of [
      [DEVICE_STATUS.PENDING_APPROVAL, "DEVICE_PENDING_APPROVAL"],
      ["released", "DEVICE_RELEASED"],
      [DEVICE_STATUS.REJECTED, "DEVICE_REJECTED"],
    ] as const) {
      mocks.findDeviceById.mockResolvedValue({ ...activeDevice, status, licenseId: null });
      const result = await authenticateDeviceHeartbeat("dev-1");
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ code });
    }
  });

  it("denies released device with HTTP 403 policy code", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      status: "released",
      licenseId: null,
    });

    const result = await authenticateDeviceHeartbeat("dev-1");

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.statusCode).toBe(403);
      expect(result.code).toBe("DEVICE_RELEASED");
    }
  });

  it("denies blocked device", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      status: DEVICE_STATUS.BLOCKED,
    });
    chainSelect([license]);

    const result = await authenticateDeviceHeartbeat("dev-1");

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_BLOCKED");
      expect(result.statusCode).toBe(403);
    }
  });

  it("denies rejected device", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      status: DEVICE_STATUS.REJECTED,
      licenseId: null,
    });

    const result = await authenticateDeviceHeartbeat("dev-1");

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_REJECTED");
    }
  });

  it("denies when bound license row is inactive", async () => {
    mocks.findDeviceById.mockResolvedValue(activeDevice);
    chainSelect([{ ...license, status: "revoked" }]);

    const result = await authenticateDeviceHeartbeat("dev-1", "KEY-1");

    expect(result.ok).toBe(false);
    if (!result.ok && "error" in result) {
      expect(result.error).toBe("invalid_license");
      expect(result.statusCode).toBe(403);
    }
  });

  it("denies org mismatch between device and license", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      orgId: "org-other",
    });
    chainSelect([license]);

    const result = await authenticateDeviceHeartbeat("dev-1", "KEY-1");

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_ORG_MISMATCH");
    }
  });
});

describe("formatPosDeviceAuthFailure", () => {
  it("maps policy denial to stable code payload", () => {
    expect(
      formatPosDeviceAuthFailure({
        ok: false,
        code: "DEVICE_BLOCKED",
        message: "Device has been blocked.",
        statusCode: 403,
      }),
    ).toEqual({
      ok: false,
      code: "DEVICE_BLOCKED",
      message: "Device has been blocked.",
    });
  });
});

describe("policy codes for blocked rejected invalid", () => {
  const cases = [
    ["blocked", "DEVICE_BLOCKED"],
    ["rejected", "DEVICE_REJECTED"],
    ["weird", "DEVICE_INVALID_STATUS"],
  ] as const;

  for (const [status, code] of cases) {
    it(`maps ${status} to ${code}`, async () => {
      mocks.findDeviceById.mockResolvedValue({
        ...activeDevice,
        status,
        licenseId: status === "blocked" ? "lic-1" : null,
      });
      chainSelect([license]);

      const result = await authenticatePosDevice({
        deviceId: "dev-1",
        licenseKey: "KEY-1",
      });

      expect(result.ok).toBe(false);
      if (!result.ok && "code" in result) {
        expect(result.code).toBe(code);
      }
    });
  }
});

describe("active without licenseId", () => {
  it("returns DEVICE_NOT_BOUND", async () => {
    mocks.findDeviceById.mockResolvedValue({
      ...activeDevice,
      licenseId: null,
    });
    chainSelect([license]);

    const result = await authenticatePosDevice({
      deviceId: "dev-1",
      licenseKey: "KEY-1",
    });

    expect(result.ok).toBe(false);
    if (!result.ok && "code" in result) {
      expect(result.code).toBe("DEVICE_NOT_BOUND");
    }
  });
});
