/**
 * EMP.PORTAL.1b — Business Portal employee management.
 *
 * Owner-only management through the existing Cloud APIs (EMP.1b.3,
 * EMP.OWNER.1, EMP.DEVICE.1). Authorization and organization isolation are
 * enforced server-side; this page only reflects the result. PINs are never
 * displayed — only whether a PIN is set.
 */

import React from "react";
import { Plus, RefreshCw } from "lucide-react";

import { DeviceConfirmDialog } from "../components/devices/DeviceConfirmDialog";
import {
  EmployeeDevicesDialog,
  EmployeeFormDialog,
  EmployeePermissionsDialog,
  EmployeePinDialog,
  roleLabel,
} from "../components/employees/EmployeeDialogs";
import {
  buildEmployeeRows,
  diffDeviceSelection,
  employeeErrorKey,
  employeePageAccess,
  type EmployeeRowView,
} from "../lib/employees/employeePortalState";
import {
  assignEmployeeDevice,
  createPortalEmployee,
  getPortalEmployeePermissions,
  resetPortalEmployeePin,
  setPortalEmployeePermissions,
  setPortalEmployeeActive,
  unassignEmployeeDevice,
  updatePortalEmployee,
  type EmployeeRole,
  type PortalEmployeePermission,
} from "../lib/employees/portalEmployeeApi";
import { usePortalEmployees } from "../lib/employees/usePortalEmployees";
import { useLanguage } from "../lib/LanguageContext";
import { portalLicenseStatusBadge, portalPageShell, portalPageSubtitle, portalPageTitle } from "../lib/portalUi";
import { useTheme } from "../lib/theme";
import { getPortalTranslations } from "../lib/translations";

type Modal =
  | { kind: "create" }
  | { kind: "edit"; row: EmployeeRowView }
  | { kind: "pin"; row: EmployeeRowView }
  | { kind: "devices"; row: EmployeeRowView }
  | { kind: "permissions"; row: EmployeeRowView }
  | { kind: "deactivate"; row: EmployeeRowView }
  | { kind: "reactivate"; row: EmployeeRowView }
  | { kind: "confirmUnassign"; row: EmployeeRowView; desired: string[] }
  | null;

export default function PortalEmployeesPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const t = getPortalTranslations(language).employees;
  const data = usePortalEmployees();

  const [modal, setModal] = React.useState<Modal>(null);
  const [busy, setBusy] = React.useState(false);
  const [modalError, setModalError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  // EMP.PORTAL.2 — permissions of the employee whose dialog is open.
  const [perms, setPerms] = React.useState<{
    employeeId: string;
    list: PortalEmployeePermission[] | null;
    error: string | null;
  } | null>(null);
  const permsEmployeeId = modal?.kind === "permissions" ? modal.row.id : null;

  React.useEffect(() => {
    if (!permsEmployeeId) {
      setPerms(null);
      return undefined;
    }
    let cancelled = false;
    setPerms({ employeeId: permsEmployeeId, list: null, error: null });
    getPortalEmployeePermissions(permsEmployeeId)
      .then((list) => {
        if (!cancelled) setPerms({ employeeId: permsEmployeeId, list, error: null });
      })
      .catch((err) => {
        if (!cancelled) setPerms({ employeeId: permsEmployeeId, list: null, error: t[employeeErrorKey(err)] });
      });
    return () => {
      cancelled = true;
    };
  }, [permsEmployeeId, t]);

  React.useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const rows = React.useMemo(
    () =>
      buildEmployeeRows({
        employees: data.employees,
        assignments: data.assignments,
        devices: data.devices,
        unnamedDevice: t.unnamedDevice,
      }),
    [data.employees, data.assignments, data.devices, t.unnamedDevice],
  );

  const close = React.useCallback(() => {
    if (busy) return;
    setModal(null);
    setModalError(null);
  }, [busy]);

  /** Runs a mutation, then reloads; errors stay in the open dialog. */
  const run = React.useCallback(
    async (action: () => Promise<unknown>, successToast: string) => {
      if (busy) return;
      setBusy(true);
      setModalError(null);
      try {
        await action();
        setModal(null);
        setToast(successToast);
        await data.reload();
      } catch (err) {
        setModalError(t[employeeErrorKey(err)]);
      } finally {
        setBusy(false);
      }
    },
    [busy, data, t],
  );

  const saveDevices = React.useCallback(
    (row: EmployeeRowView, desired: string[], confirmed: boolean) => {
      const current = (row.devices ?? []).map((d) => d.deviceId);
      const diff = diffDeviceSelection(current, desired);
      if (diff.assign.length === 0 && diff.unassign.length === 0) {
        setModal(null);
        return;
      }
      if (diff.unassign.length > 0 && !confirmed) {
        setModalError(null);
        setModal({ kind: "confirmUnassign", row, desired });
        return;
      }
      void run(async () => {
        for (const id of diff.assign) await assignEmployeeDevice(row.id, id);
        for (const id of diff.unassign) await unassignEmployeeDevice(row.id, id);
      }, t.toastDevicesSaved);
    },
    [run, t],
  );

  const access = data.error ? employeePageAccess(data.error) : null;
  const accessMessage =
    access === "owner_only"
      ? t.errorOwnerOnly
      : access === "owner_unassigned"
        ? t.errorOwnerUnassigned
        : access === "unavailable"
          ? t.errorUnavailable
          : t.loadError;
  const canManage = !data.loading && !data.error;

  return (
    <div className={`${portalPageShell()} portal-employees-page`}>
      <header className="portal-channels-header">
        <div>
          <h1 className={portalPageTitle(isLight)}>{t.title}</h1>
          <p className={portalPageSubtitle(isLight)}>{t.subtitle}</p>
          {data.employees.some((e) => e.credential?.hasPin) ? (
            <p className="portal-employee-hint" data-testid="employees-pin-policy">
              {t.pinPolicyNotice}
            </p>
          ) : null}
        </div>
        <div className="portal-channels-actions">
          <button
            type="button"
            className="portal-channel-btn-secondary"
            onClick={() => void data.reload()}
            disabled={data.loading || data.refreshing}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>{t.refresh}</span>
          </button>
          {canManage ? (
            <button
              type="button"
              className="portal-channel-btn-primary"
              onClick={() => {
                setModalError(null);
                setModal({ kind: "create" });
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t.add}</span>
            </button>
          ) : null}
        </div>
      </header>

      {toast ? (
        <div className="portal-channel-toast" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}

      {data.loading ? (
        <div className="portal-channel-state" aria-busy="true">
          {t.loading}
        </div>
      ) : data.error ? (
        <div className="portal-channel-alert" role="alert">
          <p>{accessMessage}</p>
          {access === "error" || access === "unavailable" ? (
            <button type="button" className="portal-channel-link-btn" onClick={() => void data.reload()}>
              {t.retry}
            </button>
          ) : null}
        </div>
      ) : rows.length === 0 ? (
        <div className="portal-channel-empty">
          <p>{t.empty}</p>
          <button
            type="button"
            className="portal-channel-btn-primary"
            onClick={() => {
              setModalError(null);
              setModal({ kind: "create" });
            }}
          >
            {t.emptyCta}
          </button>
        </div>
      ) : (
        <div className="portal-table-wrapper">
          {data.devicesError ? (
            <p className="portal-employee-hint" role="alert">
              {t.devicesLoadError}
            </p>
          ) : null}
          <p className="portal-product-count">{t.count.replace("{{count}}", String(rows.length))}</p>
          <table className="portal-table">
            <thead>
              <tr>
                <th>{t.colName}</th>
                <th>{t.colRole}</th>
                <th>{t.colStatus}</th>
                <th>{t.colPin}</th>
                <th>{t.colDevices}</th>
                <th>{t.colActions}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className={row.active ? undefined : "portal-employee-row--inactive"}>
                  <td data-label={t.colName}>
                    <bdi>{row.displayName}</bdi>
                  </td>
                  <td data-label={t.colRole}>{roleLabel(t, row.role)}</td>
                  <td data-label={t.colStatus}>
                    <span className={portalLicenseStatusBadge(row.active ? "active" : "inactive", isLight)}>
                      {row.active ? t.statusActive : t.statusInactive}
                    </span>
                  </td>
                  <td data-label={t.colPin}>{row.hasPin ? t.pinSet : t.pinMissing}</td>
                  <td data-label={t.colDevices}>
                    {row.devices === null ? (
                      <span className="portal-employee-muted">{t.devicesLoadErrorShort}</span>
                    ) : row.devices.length === 0 ? (
                      <span className="portal-employee-muted">{t.devicesNone}</span>
                    ) : (
                      <ul className="portal-employee-chips">
                        {row.devices.map((d) => (
                          <li
                            key={d.deviceId}
                            className={`portal-employee-chip${d.usable ? "" : " portal-employee-chip--muted"}`}
                            title={d.usable ? undefined : t.deviceUnusable}
                          >
                            <bdi>{d.name}</bdi>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="portal-table-actions" data-label={t.colActions}>
                    <div className="portal-employee-actions">
                      <button
                        type="button"
                        className="portal-channel-btn-secondary"
                        onClick={() => {
                          setModalError(null);
                          setModal({ kind: "edit", row });
                        }}
                      >
                        {t.actionEdit}
                      </button>
                      <button
                        type="button"
                        className="portal-channel-btn-secondary"
                        disabled={!row.active}
                        onClick={() => {
                          setModalError(null);
                          setModal({ kind: "pin", row });
                        }}
                      >
                        {t.actionResetPin}
                      </button>
                      <button
                        type="button"
                        className="portal-channel-btn-secondary"
                        disabled={row.devices === null || Boolean(data.devicesError)}
                        onClick={() => {
                          setModalError(null);
                          setModal({ kind: "devices", row });
                        }}
                      >
                        {t.actionDevices}
                      </button>
                      <button
                        type="button"
                        className="portal-channel-btn-secondary"
                        data-testid="employee-action-permissions"
                        onClick={() => {
                          setModalError(null);
                          setModal({ kind: "permissions", row });
                        }}
                      >
                        {t.actionPermissions}
                      </button>
                      <button
                        type="button"
                        className="portal-channel-btn-secondary"
                        onClick={() => {
                          setModalError(null);
                          setModal({ kind: row.active ? "deactivate" : "reactivate", row });
                        }}
                      >
                        {row.active ? t.actionDeactivate : t.actionReactivate}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal?.kind === "create" ? (
        <EmployeeFormDialog
          mode="create"
          t={t}
          isLight={isLight}
          busy={busy}
          serverError={modalError}
          onCancel={close}
          onSubmit={(v) => void run(() => createPortalEmployee(v), t.toastCreated)}
        />
      ) : null}

      {modal?.kind === "edit" ? (
        <EmployeeFormDialog
          mode="edit"
          t={t}
          isLight={isLight}
          initial={{ displayName: modal.row.displayName, role: modal.row.role }}
          busy={busy}
          serverError={modalError}
          onCancel={close}
          onSubmit={(v) => {
            const patch: { displayName?: string; role?: EmployeeRole } = {};
            if (v.displayName !== modal.row.displayName) patch.displayName = v.displayName;
            if (v.role !== modal.row.role) patch.role = v.role;
            if (!patch.displayName && !patch.role) {
              close();
              return;
            }
            void run(() => updatePortalEmployee(modal.row.id, patch), t.toastUpdated);
          }}
        />
      ) : null}

      {modal?.kind === "pin" ? (
        <EmployeePinDialog
          t={t}
          isLight={isLight}
          employeeName={modal.row.displayName}
          busy={busy}
          serverError={modalError}
          onCancel={close}
          onSubmit={(pin) => void run(() => resetPortalEmployeePin(modal.row.id, pin), t.toastPinReset)}
        />
      ) : null}

      {modal?.kind === "devices" ? (
        <EmployeeDevicesDialog
          t={t}
          isLight={isLight}
          employeeName={modal.row.displayName}
          employeeActive={modal.row.active}
          devices={data.devices}
          assignedDeviceIds={(modal.row.devices ?? []).map((d) => d.deviceId)}
          busy={busy}
          serverError={modalError}
          onCancel={close}
          onSubmit={(desired) => saveDevices(modal.row, desired, false)}
        />
      ) : null}

      {modal?.kind === "permissions" ? (
        <EmployeePermissionsDialog
          key={perms?.employeeId === modal.row.id && perms.list ? "loaded" : "loading"}
          t={t}
          isLight={isLight}
          employeeName={modal.row.displayName}
          roleText={roleLabel(t, modal.row.role)}
          employeeActive={modal.row.active}
          permissions={perms?.employeeId === modal.row.id ? perms.list : null}
          loadError={perms?.employeeId === modal.row.id ? perms.error : null}
          busy={busy}
          serverError={modalError}
          onCancel={close}
          onSave={(overrides) =>
            void run(() => setPortalEmployeePermissions(modal.row.id, overrides), t.toastPermissionsSaved)
          }
          onReset={() =>
            void run(() => setPortalEmployeePermissions(modal.row.id, []), t.toastPermissionsReset)
          }
        />
      ) : null}

      {modal?.kind === "confirmUnassign" ? (
        <DeviceConfirmDialog
          open
          theme={isLight ? "light" : "dark"}
          title={t.confirmUnassignTitle}
          description={t.confirmUnassignDescription.replace("{{name}}", "⁨" + modal.row.displayName + "⁩")}
          notice={t.confirmUnassignNotice}
          cancelLabel={t.cancel}
          confirmLabel={t.confirmUnassign}
          variant="warning"
          busy={busy}
          error={modalError}
          onCancel={close}
          onConfirm={() => saveDevices(modal.row, modal.desired, true)}
        />
      ) : null}

      {modal?.kind === "deactivate" ? (
        <DeviceConfirmDialog
          open
          theme={isLight ? "light" : "dark"}
          title={t.confirmDeactivateTitle}
          description={t.confirmDeactivateDescription.replace("{{name}}", "⁨" + modal.row.displayName + "⁩")}
          notice={t.confirmDeactivateNotice}
          cancelLabel={t.cancel}
          confirmLabel={t.confirmDeactivate}
          variant="destructive"
          busy={busy}
          error={modalError}
          onCancel={close}
          onConfirm={() => void run(() => setPortalEmployeeActive(modal.row.id, false), t.toastDeactivated)}
        />
      ) : null}

      {modal?.kind === "reactivate" ? (
        <DeviceConfirmDialog
          open
          theme={isLight ? "light" : "dark"}
          title={t.confirmReactivateTitle}
          description={t.confirmReactivateDescription.replace("{{name}}", "⁨" + modal.row.displayName + "⁩")}
          cancelLabel={t.cancel}
          confirmLabel={t.confirmReactivate}
          variant="default"
          busy={busy}
          error={modalError}
          onCancel={close}
          onConfirm={() => void run(() => setPortalEmployeeActive(modal.row.id, true), t.toastReactivated)}
        />
      ) : null}
    </div>
  );
}
