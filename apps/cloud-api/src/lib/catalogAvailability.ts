import { and, eq, inArray } from "drizzle-orm";

import { db } from "../db/client.js";
import {
  catalogProductDevices,
  catalogProducts,
} from "../db/schema/catalogProducts.js";
import { devices } from "../db/schema/devices.js";
import { DEVICE_STATUS } from "./deviceAccessPolicy.js";
import { isCatalogUuid } from "./catalogProductValidation.js";

export const AVAILABILITY_ALL_DEVICES = "all_devices";
export const AVAILABILITY_SELECTED_DEVICES = "selected_devices";

export type CatalogAvailabilityMode =
  | typeof AVAILABILITY_ALL_DEVICES
  | typeof AVAILABILITY_SELECTED_DEVICES;

export type CatalogAssignedDevice = {
  id: string;
  name: string;
  type: string;
  lifecycleStatus: string;
};

export type ParsedAvailability =
  | { omitted: true }
  | {
      omitted: false;
      mode: CatalogAvailabilityMode;
      deviceIds: string[];
    }
  | { omitted: false; ok: false; code: string; message: string; field: string };

function failure(code: string, message: string, field: string) {
  return { omitted: false as const, ok: false as const, code, message, field };
}

export function normalizeAvailabilityMode(value: unknown): CatalogAvailabilityMode {
  return value === AVAILABILITY_SELECTED_DEVICES
    ? AVAILABILITY_SELECTED_DEVICES
    : AVAILABILITY_ALL_DEVICES;
}

export function isProductAssignedToDevice(
  mode: CatalogAvailabilityMode,
  assignedDeviceIds: string[],
  deviceId: string | null | undefined,
): boolean {
  if (mode !== AVAILABILITY_SELECTED_DEVICES) return true;
  const id = String(deviceId || "").trim();
  if (!id) return false;
  return assignedDeviceIds.includes(id);
}

export function parseAvailabilityInput(input: {
  availabilityMode?: unknown;
  assignedDeviceIds?: unknown;
  deviceIds?: unknown;
}):
  | { omitted: true }
  | { omitted: false; mode: CatalogAvailabilityMode; deviceIds: string[] }
  | { omitted: false; ok: false; code: string; message: string; field: string } {
  const modeRaw = input.availabilityMode;
  const idsRaw = input.assignedDeviceIds !== undefined ? input.assignedDeviceIds : input.deviceIds;
  if (modeRaw === undefined && idsRaw === undefined) {
    return { omitted: true };
  }

  let mode: CatalogAvailabilityMode = AVAILABILITY_ALL_DEVICES;
  if (modeRaw !== undefined && modeRaw !== null && modeRaw !== "") {
    if (modeRaw !== AVAILABILITY_ALL_DEVICES && modeRaw !== AVAILABILITY_SELECTED_DEVICES) {
      return failure(
        "invalid_availability",
        "availabilityMode must be all_devices or selected_devices.",
        "availabilityMode",
      );
    }
    mode = modeRaw;
  } else if (idsRaw !== undefined) {
    mode = AVAILABILITY_SELECTED_DEVICES;
  }

  if (mode === AVAILABILITY_ALL_DEVICES) {
    return { omitted: false, mode, deviceIds: [] };
  }

  if (idsRaw === undefined || idsRaw === null) {
    return { omitted: false, mode, deviceIds: [] };
  }
  if (!Array.isArray(idsRaw)) {
    return failure(
      "invalid_availability",
      "assignedDeviceIds must be an array of device IDs.",
      "assignedDeviceIds",
    );
  }

  const deviceIds: string[] = [];
  const seen = new Set<string>();
  for (const value of idsRaw) {
    if (typeof value !== "string" || !isCatalogUuid(value.trim())) {
      return failure(
        "invalid_availability",
        "assignedDeviceIds must contain valid device UUIDs.",
        "assignedDeviceIds",
      );
    }
    const id = value.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    deviceIds.push(id);
  }
  return { omitted: false, mode, deviceIds };
}

export function stripAvailabilityWriteFields(input: Record<string, unknown>) {
  const {
    availabilityMode: _mode,
    assignedDeviceIds: _ids,
    deviceIds: _alias,
    ...rest
  } = input;
  return rest;
}

export async function assertAssignableOrgDevices(
  orgId: string,
  deviceIds: string[],
): Promise<
  | { ok: true }
  | { ok: false; code: string; message: string; field: string }
> {
  if (deviceIds.length === 0) return { ok: true };
  const rows = await db
    .select({
      id: devices.id,
      orgId: devices.orgId,
      status: devices.status,
      releasedAt: devices.releasedAt,
      blockedAt: devices.blockedAt,
      archivedAt: devices.archivedAt,
    })
    .from(devices)
    .where(and(eq(devices.orgId, orgId), inArray(devices.id, deviceIds)));

  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const deviceId of deviceIds) {
    const row = byId.get(deviceId);
    if (!row) {
      return {
        ok: false,
        code: "DEVICE_NOT_FOUND",
        message: "One or more devices do not belong to this organization.",
        field: "assignedDeviceIds",
      };
    }
    const status = String(row.status || "").toLowerCase();
    if (
      status !== DEVICE_STATUS.ACTIVE ||
      row.releasedAt ||
      row.blockedAt ||
      row.archivedAt
    ) {
      return {
        ok: false,
        code: "DEVICE_NOT_ASSIGNABLE",
        message: "Products can only be assigned to active authorized devices.",
        field: "assignedDeviceIds",
      };
    }
  }
  return { ok: true };
}

type CatalogWriteClient = {
  insert: typeof db.insert;
  update: typeof db.update;
  delete: typeof db.delete;
};

export async function replaceProductDeviceAssignments(
  orgId: string,
  productId: string,
  deviceIds: string[],
  client: CatalogWriteClient = db,
) {
  await client
    .delete(catalogProductDevices)
    .where(
      and(
        eq(catalogProductDevices.orgId, orgId),
        eq(catalogProductDevices.productId, productId),
      ),
    );
  if (deviceIds.length === 0) return;
  await client.insert(catalogProductDevices).values(
    deviceIds.map((deviceId) => ({
      orgId,
      productId,
      deviceId,
    })),
  );
}

export async function loadAssignmentsByProduct(
  orgId: string,
  productIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (productIds.length === 0) return map;
  const rows = await db
    .select({
      productId: catalogProductDevices.productId,
      deviceId: catalogProductDevices.deviceId,
    })
    .from(catalogProductDevices)
    .where(
      and(
        eq(catalogProductDevices.orgId, orgId),
        inArray(catalogProductDevices.productId, productIds),
      ),
    );
  for (const row of rows) {
    const current = map.get(row.productId) ?? [];
    current.push(row.deviceId);
    map.set(row.productId, current);
  }
  return map;
}

export async function loadAssignedDevicesForOrg(
  orgId: string,
  deviceIds: string[],
): Promise<CatalogAssignedDevice[]> {
  if (deviceIds.length === 0) return [];
  const rows = await db
    .select({
      id: devices.id,
      name: devices.name,
      type: devices.type,
      status: devices.status,
    })
    .from(devices)
    .where(and(eq(devices.orgId, orgId), inArray(devices.id, deviceIds)));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    lifecycleStatus: row.status,
  }));
}

export async function assignCreatedProductToSourceDevice(
  orgId: string,
  productId: string,
  deviceId: string,
) {
  const checked = await assertAssignableOrgDevices(orgId, [deviceId]);
  if (!checked.ok) return checked;
  await db.transaction(async (tx) => {
    await tx
      .update(catalogProducts)
      .set({
        availabilityMode: AVAILABILITY_SELECTED_DEVICES,
        updatedAt: new Date(),
      })
      .where(and(eq(catalogProducts.orgId, orgId), eq(catalogProducts.id, productId)));
    await replaceProductDeviceAssignments(orgId, productId, [deviceId], tx);
  });
  return { ok: true as const };
}
