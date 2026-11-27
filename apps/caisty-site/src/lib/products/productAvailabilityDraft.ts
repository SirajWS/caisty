import type { CatalogAvailabilityMode, CatalogProduct } from "./portalProductApi";

export type AvailabilityDraft = {
  mode: CatalogAvailabilityMode;
  assignedDeviceIds: string[];
};

export function productToAvailabilityDraft(product: CatalogProduct): AvailabilityDraft {
  const mode =
    product.availabilityMode === "selected_devices" ? "selected_devices" : "all_devices";
  return {
    mode,
    assignedDeviceIds: [...(product.assignedDeviceIds ?? [])],
  };
}

export function availabilityWriteBody(draft: AvailabilityDraft): {
  availabilityMode: CatalogAvailabilityMode;
  assignedDeviceIds: string[];
} {
  if (draft.mode === "selected_devices") {
    return {
      availabilityMode: "selected_devices",
      assignedDeviceIds: [...new Set(draft.assignedDeviceIds)],
    };
  }
  return { availabilityMode: "all_devices", assignedDeviceIds: [] };
}

export function availabilityDraftsEqual(left: AvailabilityDraft, right: AvailabilityDraft): boolean {
  if (left.mode !== right.mode) return false;
  if (left.mode === "all_devices") return true;
  const a = [...left.assignedDeviceIds].sort();
  const b = [...right.assignedDeviceIds].sort();
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
