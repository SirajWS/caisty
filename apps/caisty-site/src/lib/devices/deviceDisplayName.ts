/**
 * EMP.DEVICE.2 — one way to show a device: the Cloud station identifier
 * followed by the Cloud name (e.g. "K20 — Restaurant – Caisse principale").
 * The station code always comes from Cloud; it is never generated here.
 * Name rules mirror the Cloud policy (deviceRenameService.validateDeviceName).
 */

export const DEVICE_NAME_MAX = 64;

export function deviceDisplayLabel(
  name: string | null | undefined,
  stationCode: string | null | undefined,
  fallback: string,
): string {
  const base = name?.trim() || fallback;
  const code = stationCode?.trim();
  return code ? `${code} — ${base}` : base;
}

/** Same normalization the Cloud applies before saving. */
export function normalizeDeviceNameInput(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/g, " ").trim();
}

export type DeviceNameErrorKey = "renameErrorEmpty" | "renameErrorTooLong" | "renameErrorInvalid";

export function validateDeviceNameInput(raw: string): DeviceNameErrorKey | null {
  const name = normalizeDeviceNameInput(raw);
  if (!name) return "renameErrorEmpty";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f<>]/.test(name)) return "renameErrorInvalid";
  if ([...name].length > DEVICE_NAME_MAX) return "renameErrorTooLong";
  return null;
}

/** Map a rename API failure code to a translation key. */
export function deviceRenameErrorKey(
  code: string | undefined,
): "renameErrorInvalid" | "renameErrorOwnerOnly" | "renameErrorNotRenameable" | null {
  switch (code) {
    case "INVALID_DEVICE_NAME":
      return "renameErrorInvalid";
    case "NOT_ORG_OWNER":
    case "OWNER_UNASSIGNED":
      return "renameErrorOwnerOnly";
    case "DEVICE_NOT_RENAMEABLE":
      return "renameErrorNotRenameable";
    default:
      return null;
  }
}
