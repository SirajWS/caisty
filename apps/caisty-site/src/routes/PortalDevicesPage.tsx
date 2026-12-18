import React from "react";
import { usePortalOutlet } from "./PortalLayout";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { getPortalTranslations } from "../lib/translations";
import { portalLocaleTag } from "../lib/portalLocale";
import { usePosRelease } from "../lib/posHub/posReleaseCloud";
import { deriveDeviceManagementState } from "../lib/devices/deriveDeviceManagementState";
import { usePortalDeviceManagement } from "../lib/devices/usePortalDeviceManagement";
import {
  formatDeviceApiError,
  PortalDeviceApiError,
  renamePortalDevice,
  type PortalDeviceActionKind,
} from "../lib/devices/portalDeviceApi";
import {
  DEVICE_NAME_MAX,
  deviceDisplayLabel,
  deviceRenameErrorKey,
  normalizeDeviceNameInput,
  validateDeviceNameInput,
} from "../lib/devices/deviceDisplayName";
import type { DeviceDialogState } from "../lib/devices/deviceManagementTypes";
import { DeviceManagementOverview } from "../components/devices/DeviceManagementOverview";
import { DeviceLifecycleCard } from "../components/devices/DeviceLifecycleCard";
import { DeviceEmptyState } from "../components/devices/DeviceEmptyState";
import { DevicesFooter } from "../components/devices/DevicesFooter";
import { DeviceConfirmDialog } from "../components/devices/DeviceConfirmDialog";
import {
  approvalDialogNotice,
  approvedToastText,
  type SeatSnapshot,
} from "../lib/devices/deviceSeatDisplay";
import { portalPageShell, portalPageSubtitle, portalPageTitle } from "../lib/portalUi";
import { DeviceAssignedEmployees } from "../components/devices/DeviceAssignedEmployees";
import { assignmentDeviceIds } from "../lib/devices/deviceEmployeeAssignments";
import { useDeviceEmployeeAssignments } from "../lib/devices/useDeviceEmployeeAssignments";

const PortalDevicesPage: React.FC = () => {
  const { customer: _customer } = usePortalOutlet();
  const { theme } = useTheme();
  const { language } = useLanguage();
  const t = getPortalTranslations(language);
  const d = t.devices;
  const locale = portalLocaleTag(language);
  const isLight = theme === "light";

  // CLOUD.01: official release from Caisty Cloud (GET /portal/pos/release), build config as fallback.
  const release = usePosRelease().release;
  const mgmt = usePortalDeviceManagement();

  const [dialog, setDialog] = React.useState<DeviceDialogState>(null);
  const [dialogError, setDialogError] = React.useState<string | null>(null);
  const [dialogBusy, setDialogBusy] = React.useState(false);
  // DEVICE.SEATS.DISPLAY.1: seat numbers frozen when the dialog opens, so the
  // refresh that follows an approval never feeds back into the open dialog.
  const [dialogSeats, setDialogSeats] = React.useState<SeatSnapshot | null>(null);
  const [actionToast, setActionToast] = React.useState<string | null>(null);
  // EMP.DEVICE.2: rename dialog (owner-only; Cloud is authoritative).
  const [rename, setRename] = React.useState<{
    deviceId: string;
    stationCode: string | null;
    currentName: string;
    value: string;
  } | null>(null);
  const [renameError, setRenameError] = React.useState<string | null>(null);
  const [renameBusy, setRenameBusy] = React.useState(false);
  const renameInputId = React.useId();

  const state = React.useMemo(
    () =>
      deriveDeviceManagementState({
        response: mgmt.data,
        locale,
        t,
      }),
    [mgmt.data, locale, t],
  );

  // EMP.PORTAL.1a: assigned employees (EMP.DEVICE.1, owner-only, read-only).
  const assignmentIds = React.useMemo(
    () => assignmentDeviceIds(state.devices),
    [state.devices],
  );
  const assignments = useDeviceEmployeeAssignments(
    assignmentIds,
    !mgmt.loading && !mgmt.error && assignmentIds.length > 0,
  );
  const assignedLabels = React.useMemo(
    () => ({
      title: d.employeesTitle,
      loading: d.employeesLoading,
      none: d.employeesNone,
      error: d.employeesError,
      ownerOnly: d.employeesOwnerOnly,
      unavailable: d.employeesUnavailable,
      inactive: d.employeeInactive,
      unknown: d.employeeUnknown,
      roles: {
        CASHIER: d.employeeRoleCashier,
        MANAGER: d.employeeRoleManager,
        ADMIN: d.employeeRoleAdmin,
      },
    }),
    [d],
  );

  const errorLabels = React.useMemo(
    () => ({
      default: d.actionError,
      unauthorized: d.errorUnauthorized,
      network: d.errorNetwork,
      notFound: d.errorNotFound,
      invalidTransition: d.errorInvalidTransition,
      limitReached: d.errorLimitReached,
      licenseInvalid: d.errorLicenseInvalid,
      orgMismatch: d.errorOrgMismatch,
      releaseFailed: d.releaseDialogError,
      serviceUnavailable: d.errorServiceUnavailable,
    }),
    [d],
  );

  const limitHint = React.useCallback(
    (used: number, max: number | null, remaining: number) =>
      d.errorLimitReachedDetail
        .replace("{{used}}", String(used))
        .replace("{{max}}", String(max ?? "—"))
        .replace("{{remaining}}", String(remaining)),
    [d],
  );

  const loadErrorMessage = React.useMemo(
    () =>
      mgmt.error
        ? formatDeviceApiError(mgmt.error, errorLabels, limitHint)
        : d.loadError,
    [mgmt.error, errorLabels, limitHint, d.loadError],
  );

  const closeDialog = React.useCallback(() => {
    if (dialogBusy) return;
    setDialog(null);
    setDialogSeats(null);
    setDialogError(null);
  }, [dialogBusy]);

  const openAction = React.useCallback(
    (deviceId: string, deviceName: string, kind: DeviceDialogState extends null ? never : NonNullable<DeviceDialogState>["kind"]) => {
      if (mgmt.actionBusyDeviceId) return;
      setDialogError(null);
      setDialogSeats({
        unlimitedDevices: state.seats.unlimitedDevices,
        maxDevices: state.seats.maxDevices,
        usedDevices: state.seats.usedDevices,
      });
      setDialog({ deviceId, deviceName, kind });
    },
    [mgmt.actionBusyDeviceId, state.seats],
  );

  const confirmDialog = React.useCallback(async () => {
    if (!dialog || dialogBusy || mgmt.actionBusyDeviceId) return;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const response = await mgmt.runAction(
        dialog.deviceId,
        dialog.kind as PortalDeviceActionKind,
      );
      setDialog(null);
      setDialogSeats(null);
      setActionToast(
        dialog.kind === "approve"
          ? approvedToastText(d.actionApprove, response, t.deviceSeats)
          : dialog.kind === "reject"
            ? d.actionReject
            : dialog.kind === "block"
              ? d.actionBlock
              : dialog.kind === "unblock"
                ? d.actionUnblock
                : d.actionRelease,
      );
    } catch (err) {
      const message = formatDeviceApiError(err, errorLabels, limitHint);
      setDialogError(message);
      if (err instanceof PortalDeviceApiError && err.shouldReload) {
        await mgmt.reload();
        // Back to the live (refreshed) seat numbers after a failed action.
        setDialogSeats(null);
      }
    } finally {
      setDialogBusy(false);
    }
  }, [dialog, dialogBusy, mgmt, errorLabels, limitHint, d, t.deviceSeats]);

  const openRename = React.useCallback(
    (deviceId: string) => {
      const card = state.devices.find((c) => c.id === deviceId);
      if (!card || mgmt.actionBusyDeviceId) return;
      setRenameError(null);
      setRename({
        deviceId,
        stationCode: card.stationCode,
        currentName: card.name,
        value: card.name,
      });
    },
    [state.devices, mgmt.actionBusyDeviceId],
  );

  const closeRename = React.useCallback(() => {
    if (renameBusy) return;
    setRename(null);
    setRenameError(null);
  }, [renameBusy]);

  const confirmRename = React.useCallback(async () => {
    if (!rename || renameBusy) return;
    const invalid = validateDeviceNameInput(rename.value);
    if (invalid) {
      setRenameError(d[invalid]);
      return;
    }
    setRenameBusy(true);
    setRenameError(null);
    try {
      await renamePortalDevice(rename.deviceId, normalizeDeviceNameInput(rename.value));
      setRename(null);
      setActionToast(d.renameSuccess);
      await mgmt.reload();
    } catch (err) {
      const key = err instanceof PortalDeviceApiError ? deviceRenameErrorKey(err.serverCode) : null;
      setRenameError(key ? d[key] : formatDeviceApiError(err, errorLabels, limitHint));
    } finally {
      setRenameBusy(false);
    }
  }, [rename, renameBusy, d, mgmt, errorLabels, limitHint]);

  React.useEffect(() => {
    if (!actionToast) return;
    const id = window.setTimeout(() => setActionToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [actionToast]);

  const dialogContent = React.useMemo(() => {
    if (!dialog) return null;
    const seats = dialogSeats ?? state.seats;

    switch (dialog.kind) {
      case "approve":
        return {
          title: d.dialogApproveTitle,
          description: d.dialogApproveDescription,
          notice: approvalDialogNotice(seats, t.deviceSeats),
          confirm: d.dialogApproveConfirm,
          variant: "default" as const,
        };
      case "reject":
        return {
          title: d.dialogRejectTitle,
          description: d.dialogRejectDescription,
          notice: d.dialogRejectNotice,
          confirm: d.dialogRejectConfirm,
          variant: "warning" as const,
        };
      case "block":
        return {
          title: d.dialogBlockTitle,
          description: d.dialogBlockDescription,
          notice: d.dialogBlockNotice,
          confirm: d.dialogBlockConfirm,
          variant: "warning" as const,
        };
      case "unblock":
        return {
          title: d.dialogUnblockTitle,
          description: d.dialogUnblockDescription,
          notice: d.dialogUnblockNotice,
          confirm: d.dialogUnblockConfirm,
          variant: "default" as const,
        };
      case "release":
        return {
          title: d.releaseDialogTitle,
          description: d.releaseDialogDescriptionExtended,
          notice: d.releaseDialogNoticeExtended,
          confirm: d.releaseDialogConfirm,
          variant: "destructive" as const,
        };
    }
  }, [dialog, d, state.seats, dialogSeats, t.deviceSeats]);

  const cardLabels = {
    type: d.colType,
    created: d.colCreated,
    contact: d.colContact,
    version: d.colVersion,
    plan: d.colLicense,
    fingerprint: d.colFingerprint,
    approve: d.actionApprove,
    reject: d.actionReject,
    block: d.actionBlock,
    unblock: d.actionUnblock,
    release: d.actionRelease,
    approveDisabled: d.approveDisabledNoSeats,
    identifier: d.colIdentifier,
    notLicensed: d.notLicensed,
    licensePending: d.licensePendingShort,
    rename: d.actionRename,
  };

  const footerLinks = [
    { id: "licenses", label: d.footerLicenses, href: "/portal/licenses" },
    { id: "pos", label: d.footerPos, href: "/portal/pos" },
    { id: "support", label: d.footerSupport, href: "/portal/support" },
  ];

  const showEmptyHero = !mgmt.loading && !mgmt.error && !state.hasDevices;

  return (
    <div className={`${portalPageShell()} dashboard-home devices-center`}>
      <header className="space-y-1">
        <h1 className={portalPageTitle(isLight)}>{d.title}</h1>
        <p className={portalPageSubtitle(isLight)}>{d.subtitle}</p>
      </header>

      {actionToast ? (
        <p className="devices-action-toast" role="status" aria-live="polite">
          {actionToast}
        </p>
      ) : null}

      {mgmt.loading ? (
        <p className={portalPageSubtitle(isLight)}>{d.loading}</p>
      ) : mgmt.error ? (
        <div className="devices-load-error" role="alert">
          <p>{loadErrorMessage}</p>
          <button
            type="button"
            className="devices-lifecycle-action devices-lifecycle-action--primary"
            onClick={() => void mgmt.reload()}
          >
            {d.retryLoad}
          </button>
        </div>
      ) : showEmptyHero ? (
        <DeviceEmptyState
          headline={d.emptyHeadline}
          description={d.emptyDescription}
          ctaLabel={d.emptyCta}
          downloadLabel={d.emptyDownload}
          release={release}
          unavailableLabel={t.pos.downloadUnavailable}
        />
      ) : (
        <>
          <DeviceManagementOverview
            seats={state.seats}
            refreshing={mgmt.refreshing}
            labels={{
              planTitle: d.seatPlanTitle,
              noPlan: d.seatNoPlan,
              used: d.seatUsed,
              usedUnlimited: d.seatUsedUnlimited,
              available: d.seatAvailable,
              availableUnlimited: d.seatAvailableUnlimited,
              full: d.seatFull,
              overLimitBanner: d.overLimitBanner,
              statActive: d.statActive,
              statBlocked: d.statBlocked,
              statPending: d.statPending,
              refreshing: d.refreshing,
            }}
          />

          <section className="dashboard-panel dashboard-panel--wide devices-management">
            <h2 className="dashboard-panel-title">{d.managementTitle}</h2>
            {state.seats.pendingCount === 0 ? (
              <p className="devices-no-pending-hint">{d.noPendingHint}</p>
            ) : null}
            <div className="devices-grid devices-lifecycle-grid">
              {state.devices.map((device) => (
                <DeviceLifecycleCard
                  key={device.id}
                  device={device}
                  labels={cardLabels}
                  busy={mgmt.actionBusyDeviceId === device.id}
                  anyActionBusy={mgmt.actionBusyDeviceId !== null}
                  canApprove={state.canApproveNew}
                  onAction={(deviceId, action) => {
                    const card = state.devices.find((c) => c.id === deviceId);
                    openAction(deviceId, card?.name ?? d.unnamedDevice, action);
                  }}
                  onRename={openRename}
                >
                  {device.isHistorical ? null : (
                    <DeviceAssignedEmployees
                      access={assignments.access}
                      state={assignments.byDevice[device.id]}
                      labels={assignedLabels}
                    />
                  )}
                </DeviceLifecycleCard>
              ))}
            </div>
          </section>
        </>
      )}

      <DevicesFooter links={footerLinks} isLight={isLight} />

      {rename ? (
        <DeviceConfirmDialog
          open
          title={d.renameDialogTitle}
          description={d.renameDialogDescription.replace("{{station}}", rename.stationCode ?? "—")}
          cancelLabel={d.releaseDialogCancel}
          confirmLabel={d.renameSave}
          busy={renameBusy}
          error={renameError}
          onCancel={closeRename}
          onConfirm={() => void confirmRename()}
          media={
            <div>
              <p className="devices-rename-current" data-testid="device-rename-current">
                <bdi>{deviceDisplayLabel(rename.currentName, rename.stationCode, d.unnamedDevice)}</bdi>
              </p>
              <label className="devices-rename-label" htmlFor={renameInputId}>
                {d.renameFieldLabel}
              </label>
              <input
                id={renameInputId}
                className="devices-rename-input"
                value={rename.value}
                maxLength={DEVICE_NAME_MAX}
                autoComplete="off"
                autoFocus
                disabled={renameBusy}
                data-testid="device-rename-input"
                onChange={(e) => {
                  const value = e.target.value;
                  setRename((prev) => (prev ? { ...prev, value } : prev));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void confirmRename();
                }}
              />
            </div>
          }
        />
      ) : null}

      {dialog && dialogContent ? (
        <DeviceConfirmDialog
          open
          title={dialogContent.title}
          description={dialogContent.description}
          notice={dialogContent.notice}
          cancelLabel={d.releaseDialogCancel}
          confirmLabel={dialogContent.confirm}
          variant={dialogContent.variant}
          busy={dialogBusy}
          error={dialogError}
          onCancel={closeDialog}
          onConfirm={() => void confirmDialog()}
        />
      ) : null}
    </div>
  );
};

export default PortalDevicesPage;
