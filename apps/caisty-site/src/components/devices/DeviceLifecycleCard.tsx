import type { DeviceManagementCardView } from "../../lib/devices/deviceManagementTypes";
import type { PortalDeviceAllowedAction } from "../../lib/devices/portalDeviceApi";
import type { ReactNode } from "react";

const ACTION_LABEL_KEYS: Record<
  PortalDeviceAllowedAction,
  keyof DeviceLifecycleCardLabels
> = {
  approve: "approve",
  reject: "reject",
  block: "block",
  unblock: "unblock",
  release: "release",
};

export type DeviceLifecycleCardLabels = {
  type: string;
  created: string;
  contact: string;
  version: string;
  plan: string;
  fingerprint: string;
  approve: string;
  reject: string;
  block: string;
  unblock: string;
  release: string;
  approveDisabled: string;
  /** EMP.PORTAL.1a */
  identifier: string;
  notLicensed: string;
  licensePending: string;
  /** EMP.DEVICE.2 */
  rename?: string;
};

export function DeviceLifecycleCard({
  device,
  labels,
  busy,
  anyActionBusy,
  canApprove,
  onAction,
  onRename,
  children,
}: {
  device: DeviceManagementCardView;
  labels: DeviceLifecycleCardLabels;
  busy: boolean;
  anyActionBusy: boolean;
  canApprove: boolean;
  onAction: (deviceId: string, action: PortalDeviceAllowedAction) => void;
  /** EMP.DEVICE.2: open the rename dialog (owner-only; enforced by Cloud). */
  onRename?: (deviceId: string) => void;
  /** EMP.PORTAL.1a: extra per-device content (assigned employees). */
  children?: ReactNode;
}) {
  const actionsDisabled = anyActionBusy;
  const showRename = Boolean(onRename && labels.rename && device.canRename);

  return (
    <article
      className={`devices-card devices-lifecycle-card${device.isHistorical ? " devices-lifecycle-card--historical" : ""}`}
    >
      <div className="devices-card-head">
        {/* EMP.DEVICE.2: "K20 — Name" (station code from Cloud). */}
        <span
          className="devices-card-name"
          title={device.stationCode ? `${device.stationCode} — ${device.name}` : device.name}
          data-testid="device-card-label"
        >
          {device.stationCode ? (
            <>
              <span className="devices-card-station" dir="ltr" data-testid="device-station-code">
                {device.stationCode}
              </span>
              {" — "}
            </>
          ) : null}
          <bdi>{device.name}</bdi>
        </span>
        <span
          className={`devices-status-badge ${device.lifecycleBadgeClass}`}
        >
          {device.lifecycleLabel}
        </span>
      </div>
      <p className="devices-lifecycle-desc">{device.statusDescription}</p>
      <dl className="devices-card-meta">
        <div className="devices-card-row">
          <dt>{labels.identifier}</dt>
          <dd className="font-mono text-xs" title={device.fullId} dir="ltr">
            {device.shortId}
          </dd>
        </div>
        <div className="devices-card-row">
          <dt>{labels.plan}</dt>
          <dd>
            {device.licenseState === "none"
              ? labels.notLicensed
              : device.licenseState === "pending"
                ? `${device.licensePlan} (${labels.licensePending})`
                : device.licensePlan}
          </dd>
        </div>
        <div className="devices-card-row">
          <dt>{labels.type}</dt>
          <dd>{device.typeLabel}</dd>
        </div>
        <div className="devices-card-row">
          <dt>{labels.created}</dt>
          <dd>{device.createdAtLabel}</dd>
        </div>
        <div className="devices-card-row">
          <dt>{labels.contact}</dt>
          <dd>{device.lastContactLabel}</dd>
        </div>
        <div className="devices-card-row">
          <dt>{labels.version}</dt>
          <dd>{device.appVersion}</dd>
        </div>
        {device.fingerprintMasked ? (
          <div className="devices-card-row">
            <dt>{labels.fingerprint}</dt>
            <dd className="font-mono text-xs">{device.fingerprintMasked}</dd>
          </div>
        ) : null}
      </dl>
      {children}
      {device.allowedActions.length > 0 || showRename ? (
        <div className="devices-lifecycle-actions">
          {showRename ? (
            <button
              type="button"
              className="devices-lifecycle-action devices-lifecycle-action--secondary"
              disabled={actionsDisabled}
              aria-label={`${labels.rename}: ${device.name}`}
              onClick={() => onRename?.(device.id)}
            >
              {labels.rename}
            </button>
          ) : null}
          {device.allowedActions.map((action) => {
            const isApprove = action === "approve";
            const disabled =
              actionsDisabled ||
              (isApprove && !canApprove);
            const title =
              isApprove && !canApprove ? labels.approveDisabled : undefined;
            const variant =
              action === "release"
                ? "destructive"
                : action === "reject"
                  ? "secondary-destructive"
                  : action === "block"
                    ? "secondary"
                    : "primary";

            return (
              <button
                key={action}
                type="button"
                className={`devices-lifecycle-action devices-lifecycle-action--${variant}`}
                disabled={disabled}
                title={title}
                aria-label={`${labels[ACTION_LABEL_KEYS[action]]}: ${device.name}`}
                aria-busy={busy}
                onClick={() => onAction(device.id, action)}
              >
                {labels[ACTION_LABEL_KEYS[action]]}
              </button>
            );
          })}
        </div>
      ) : null}
    </article>
  );
}
