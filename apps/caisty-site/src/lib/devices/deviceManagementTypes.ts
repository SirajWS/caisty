import type { PortalDeviceAllowedAction } from "./portalDeviceApi";

export type DeviceManagementSeatView = {
  planLabel: string;
  hasLicense: boolean;
  maxDevices: number | null;
  unlimitedDevices: boolean;
  usedDevices: number;
  availableSlots: number;
  percent: number;
  overLimit: boolean;
  activeCount: number;
  blockedCount: number;
  pendingCount: number;
  rejectedCount: number;
  releasedCount: number;
};

export type DeviceManagementCardView = {
  id: string;
  name: string;
  /** EMP.DEVICE.2: Cloud station identifier (e.g. K19), null until assigned. */
  stationCode: string | null;
  /** EMP.DEVICE.2: active, pending and blocked devices can be renamed. */
  canRename: boolean;
  lifecycleStatus: string;
  lifecycleLabel: string;
  lifecycleBadgeClass: string;
  connectivityLabel: string;
  typeLabel: string;
  createdAtLabel: string;
  lastContactLabel: string;
  fingerprintMasked: string | null;
  appVersion: string;
  licensePlan: string;
  /** EMP.PORTAL.1a: short device identifier (full id in fullId). */
  shortId: string;
  fullId: string;
  /**
   * EMP.PORTAL.1a: license association. License ids/keys are never exposed
   * in the view (existing policy); only whether a license is bound or pending.
   */
  licenseState: "bound" | "pending" | "none";
  statusDescription: string;
  allowedActions: PortalDeviceAllowedAction[];
  isHistorical: boolean;
};

export type DeviceManagementDerivedState = {
  seats: DeviceManagementSeatView;
  devices: DeviceManagementCardView[];
  hasDevices: boolean;
  hasActionableDevices: boolean;
  canApproveNew: boolean;
};

export type DeviceDialogKind =
  | "approve"
  | "reject"
  | "block"
  | "unblock"
  | "release";

export type DeviceDialogState = {
  deviceId: string;
  deviceName: string;
  kind: DeviceDialogKind;
} | null;
