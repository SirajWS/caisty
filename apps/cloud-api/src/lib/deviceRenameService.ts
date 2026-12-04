/**
 * EMP.DEVICE.2 — Device name synchronization.
 *
 * Caisty Cloud is the authoritative source of a device's display name.
 * Renaming changes ONLY `devices.name`: never the device id, station code,
 * license binding, seat usage, employee assignments or any sales/receipt/shift
 * record (those reference the device by id).
 *
 * Callers authorize first (merchant owner via the portal, or an employee
 * session with `cloud.manage` on the POS); this service enforces the org scope.
 */

import { and, eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { devices } from "../db/schema/devices.js";
import { licenseEvents } from "../db/schema/licenseEvents.js";
import { DEVICE_STATUS } from "./deviceAccessPolicy.js";

export const DEVICE_NAME_MAX_LENGTH = 64;
/** Hard ceiling against oversized payloads before any normalization. */
const DEVICE_NAME_RAW_MAX_LENGTH = 1024;

export type DeviceNameValidation =
  | { ok: true; name: string }
  | { ok: false; reason: "empty" | "too_long" | "invalid_chars" };

/** Trim, collapse whitespace, reject control/markup characters, max 64 chars. */
export function validateDeviceName(raw: unknown): DeviceNameValidation {
  if (typeof raw !== "string") return { ok: false, reason: "empty" };
  if (raw.length > DEVICE_NAME_RAW_MAX_LENGTH) return { ok: false, reason: "too_long" };
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, reason: "empty" };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f<>]/.test(name)) {
    return { ok: false, reason: "invalid_chars" };
  }
  if ([...name].length > DEVICE_NAME_MAX_LENGTH) return { ok: false, reason: "too_long" };
  return { ok: true, name };
}

/** Lifecycle states whose name may change (historical devices stay as recorded). */
const RENAMEABLE_STATUSES = new Set<string>([
  DEVICE_STATUS.ACTIVE,
  DEVICE_STATUS.PENDING_APPROVAL,
  DEVICE_STATUS.BLOCKED,
]);

export type DeviceRenameActor =
  | { actorType: "merchant_owner"; orgId: string; customerId: string }
  | { actorType: "employee_admin"; orgId: string; employeeId: string; deviceId: string };

export type DeviceRenameRow = {
  id: string;
  orgId: string;
  name: string;
  status: string;
  stationCode: string | null;
  licenseId: string | null;
  pendingLicenseId: string | null;
  archivedAt: Date | null;
};

export type DeviceRenameDeps = {
  findDevice: (deviceId: string) => Promise<DeviceRenameRow | null>;
  /** Must update `name` only, scoped by id AND org. */
  updateName: (input: { deviceId: string; orgId: string; name: string }) => Promise<DeviceRenameRow | null>;
  recordRenamed: (input: {
    orgId: string;
    licenseId: string;
    deviceId: string;
    previousName: string;
    name: string;
    actorType: DeviceRenameActor["actorType"];
    actorId: string;
  }) => Promise<void>;
};

export type DeviceRenameSuccess = {
  ok: true;
  changed: boolean;
  device: { id: string; name: string; stationCode: string | null };
};

export type DeviceRenameFailure = {
  ok: false;
  statusCode: number;
  code: "INVALID_DEVICE_NAME" | "DEVICE_NOT_FOUND" | "DEVICE_NOT_RENAMEABLE" | "FORBIDDEN";
  message: string;
  reason?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRow(row: typeof devices.$inferSelect | undefined | null): DeviceRenameRow | null {
  if (!row) return null;
  return {
    id: String(row.id),
    orgId: String(row.orgId),
    name: row.name,
    status: row.status,
    stationCode: row.stationCode ?? null,
    licenseId: row.licenseId ? String(row.licenseId) : null,
    pendingLicenseId: row.pendingLicenseId ? String(row.pendingLicenseId) : null,
    archivedAt: row.archivedAt ?? null,
  };
}

export const dbDeviceRenameDeps: DeviceRenameDeps = {
  async findDevice(deviceId) {
    const [row] = await db.select().from(devices).where(eq(devices.id, deviceId)).limit(1);
    return toRow(row);
  },
  async updateName({ deviceId, orgId, name }) {
    const [row] = await db
      .update(devices)
      .set({ name } as typeof devices.$inferInsert)
      .where(and(eq(devices.id, deviceId), eq(devices.orgId, orgId)))
      .returning();
    return toRow(row);
  },
  async recordRenamed(input) {
    await db.insert(licenseEvents).values({
      orgId: input.orgId,
      licenseId: input.licenseId,
      type: "device_renamed",
      metadata: {
        deviceId: input.deviceId,
        previousName: input.previousName,
        name: input.name,
        actorType: input.actorType,
        actorId: input.actorId,
      },
    });
  },
};

export async function renameOrgDevice(
  input: { actor: DeviceRenameActor; deviceId: string; name: unknown },
  deps: DeviceRenameDeps = dbDeviceRenameDeps,
): Promise<DeviceRenameSuccess | DeviceRenameFailure> {
  const deviceId = String(input.deviceId || "").trim();
  const notFound: DeviceRenameFailure = {
    ok: false,
    statusCode: 404,
    code: "DEVICE_NOT_FOUND",
    message: "Device not found.",
  };
  if (!UUID_RE.test(deviceId)) return notFound;

  // A POS admin may rename only the device its session is bound to.
  if (input.actor.actorType === "employee_admin" && input.actor.deviceId !== deviceId) {
    return { ok: false, statusCode: 403, code: "FORBIDDEN", message: "Not allowed for this device." };
  }

  const validation = validateDeviceName(input.name);
  if (!validation.ok) {
    return {
      ok: false,
      statusCode: 400,
      code: "INVALID_DEVICE_NAME",
      message: "Device name is invalid.",
      reason: validation.reason,
    };
  }

  const device = await deps.findDevice(deviceId);
  // Other organizations' devices are indistinguishable from missing ones.
  if (!device || device.orgId !== String(input.actor.orgId) || device.archivedAt) {
    return notFound;
  }
  if (!RENAMEABLE_STATUSES.has(device.status)) {
    return {
      ok: false,
      statusCode: 409,
      code: "DEVICE_NOT_RENAMEABLE",
      message: "This device can no longer be renamed.",
    };
  }

  if (device.name === validation.name) {
    return {
      ok: true,
      changed: false,
      device: { id: device.id, name: device.name, stationCode: device.stationCode },
    };
  }

  const updated = await deps.updateName({
    deviceId: device.id,
    orgId: device.orgId,
    name: validation.name,
  });
  if (!updated) return notFound;

  const licenseId = device.licenseId ?? device.pendingLicenseId;
  if (licenseId) {
    await deps.recordRenamed({
      orgId: device.orgId,
      licenseId,
      deviceId: device.id,
      previousName: device.name,
      name: updated.name,
      actorType: input.actor.actorType,
      actorId:
        input.actor.actorType === "merchant_owner"
          ? input.actor.customerId
          : input.actor.employeeId,
    });
  }

  return {
    ok: true,
    changed: true,
    device: { id: updated.id, name: updated.name, stationCode: updated.stationCode },
  };
}
