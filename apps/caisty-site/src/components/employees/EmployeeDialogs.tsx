/**
 * EMP.PORTAL.1b — Employee dialogs (create/edit, PIN reset, device assignment).
 * Uses the existing portal dialog styling (portal-product-dialog*).
 * PIN fields are write-only: never prefilled, never echoed back.
 */

import { useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { deviceDisplayLabel } from "../../lib/devices/deviceDisplayName";
import type { PortalDeviceManagementDevice } from "../../lib/devices/portalDeviceApi";
import {
  EMPLOYEE_ROLES,
  type EmployeeRole,
} from "../../lib/employees/portalEmployeeApi";
import {
  DISPLAY_NAME_MAX,
  PIN_MAX,
  isAssignableDevice,
  validateEmployeeForm,
  validatePin,
} from "../../lib/employees/employeePortalState";
import {
  portalInputClass,
  portalPrimaryCta,
  portalSecondaryCta,
  portalSectionLabel,
} from "../../lib/portalUi";
import type { PortalTranslations } from "../../lib/translations/portal";

type T = PortalTranslations["employees"];

function DialogShell({
  title,
  isLight,
  busy,
  error,
  onCancel,
  cancelLabel,
  footer,
  children,
}: {
  title: string;
  isLight: boolean;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  cancelLabel: string;
  footer: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  const content = (
    <div className="portal-product-dialog-root" role="presentation">
      <button
        type="button"
        className="portal-product-dialog-backdrop"
        aria-label={cancelLabel}
        disabled={busy}
        onClick={() => {
          if (!busy) onCancel();
        }}
      />
      <div
        className={`portal-product-dialog portal-employee-dialog ${isLight ? "is-light" : "is-dark"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="portal-product-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="portal-channel-icon-btn"
            onClick={onCancel}
            disabled={busy}
            aria-label={cancelLabel}
          >
            <X size={18} />
          </button>
        </header>
        <div className="portal-product-dialog-body">
          {error ? (
            <p className="portal-product-form-error" role="alert">
              {error}
            </p>
          ) : null}
          {children}
        </div>
        <footer className="portal-product-dialog-foot">{footer}</footer>
      </div>
    </div>
  );
  return typeof document === "undefined" ? content : createPortal(content, document.body);
}

export function roleLabel(t: T, role: string): string {
  return role === "ADMIN" ? t.roleAdmin : role === "MANAGER" ? t.roleManager : t.roleCashier;
}

function PinFields({
  t,
  isLight,
  pin,
  confirm,
  setPin,
  setConfirm,
  disabled,
}: {
  t: T;
  isLight: boolean;
  pin: string;
  confirm: string;
  setPin: (v: string) => void;
  setConfirm: (v: string) => void;
  disabled: boolean;
}) {
  const pinId = useId();
  const confirmId = useId();
  const digits = (v: string) => v.replace(/\D/g, "").slice(0, PIN_MAX);
  return (
    <div className="portal-employee-pin-grid">
      <div>
        <label className={portalSectionLabel(isLight)} htmlFor={pinId}>
          {t.fieldPin}
        </label>
        <input
          id={pinId}
          className={portalInputClass(isLight)}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={PIN_MAX}
          dir="ltr"
          value={pin}
          disabled={disabled}
          onChange={(e) => setPin(digits(e.target.value))}
        />
      </div>
      <div>
        <label className={portalSectionLabel(isLight)} htmlFor={confirmId}>
          {t.fieldPinConfirm}
        </label>
        <input
          id={confirmId}
          className={portalInputClass(isLight)}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={PIN_MAX}
          dir="ltr"
          value={confirm}
          disabled={disabled}
          onChange={(e) => setConfirm(digits(e.target.value))}
        />
      </div>
      <p className="portal-employee-hint">{t.pinHint}</p>
    </div>
  );
}

export function EmployeeFormDialog({
  mode,
  t,
  isLight,
  initial,
  busy,
  serverError,
  onCancel,
  onSubmit,
}: {
  mode: "create" | "edit";
  t: T;
  isLight: boolean;
  initial?: { displayName: string; role: EmployeeRole };
  busy: boolean;
  serverError: string | null;
  onCancel: () => void;
  onSubmit: (values: { displayName: string; role: EmployeeRole; pin: string }) => void;
}) {
  const nameId = useId();
  const roleId = useId();
  const [displayName, setDisplayName] = useState(initial?.displayName ?? "");
  const [role, setRole] = useState<EmployeeRole>(initial?.role ?? "CASHIER");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = () => {
    const key = validateEmployeeForm({ mode, displayName, role, pin, pinConfirm });
    if (key) {
      setLocalError(t[key]);
      return;
    }
    setLocalError(null);
    onSubmit({ displayName: displayName.trim(), role, pin });
  };

  return (
    <DialogShell
      title={mode === "create" ? t.dialogCreateTitle : t.dialogEditTitle}
      isLight={isLight}
      busy={busy}
      error={localError ?? serverError}
      onCancel={onCancel}
      cancelLabel={t.cancel}
      footer={
        <>
          <button type="button" className={portalSecondaryCta(isLight)} onClick={onCancel} disabled={busy}>
            {t.cancel}
          </button>
          <button type="button" className={portalPrimaryCta()} onClick={submit} disabled={busy}>
            {busy ? t.saving : t.save}
          </button>
        </>
      }
    >
      <label className={portalSectionLabel(isLight)} htmlFor={nameId}>
        {t.fieldName}
      </label>
      <input
        id={nameId}
        className={portalInputClass(isLight)}
        value={displayName}
        maxLength={DISPLAY_NAME_MAX}
        autoComplete="off"
        disabled={busy}
        onChange={(e) => setDisplayName(e.target.value)}
      />
      <label className={portalSectionLabel(isLight)} htmlFor={roleId}>
        {t.fieldRole}
      </label>
      <select
        id={roleId}
        className={portalInputClass(isLight)}
        value={role}
        disabled={busy}
        onChange={(e) => setRole(e.target.value as EmployeeRole)}
      >
        {EMPLOYEE_ROLES.map((r) => (
          <option key={r} value={r}>
            {roleLabel(t, r)}
          </option>
        ))}
      </select>
      {role === "ADMIN" ? <p className="portal-employee-hint">{t.adminHint}</p> : null}
      {mode === "create" ? (
        <PinFields
          t={t}
          isLight={isLight}
          pin={pin}
          confirm={pinConfirm}
          setPin={setPin}
          setConfirm={setPinConfirm}
          disabled={busy}
        />
      ) : null}
    </DialogShell>
  );
}

export function EmployeePinDialog({
  t,
  isLight,
  employeeName,
  busy,
  serverError,
  onCancel,
  onSubmit,
}: {
  t: T;
  isLight: boolean;
  employeeName: string;
  busy: boolean;
  serverError: string | null;
  onCancel: () => void;
  onSubmit: (pin: string) => void;
}) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const submit = () => {
    const key = validatePin(pin, confirm);
    if (key) {
      setLocalError(t[key]);
      return;
    }
    setLocalError(null);
    onSubmit(pin);
  };
  return (
    <DialogShell
      title={t.dialogPinTitle}
      isLight={isLight}
      busy={busy}
      error={localError ?? serverError}
      onCancel={onCancel}
      cancelLabel={t.cancel}
      footer={
        <>
          <button type="button" className={portalSecondaryCta(isLight)} onClick={onCancel} disabled={busy}>
            {t.cancel}
          </button>
          <button type="button" className={portalPrimaryCta()} onClick={submit} disabled={busy}>
            {busy ? t.saving : t.pinSave}
          </button>
        </>
      }
    >
      <p className="portal-employee-hint">
        {t.dialogPinDescription.replace("{{name}}", "⁨" + employeeName + "⁩")}
      </p>
      <PinFields
        t={t}
        isLight={isLight}
        pin={pin}
        confirm={confirm}
        setPin={setPin}
        setConfirm={setConfirm}
        disabled={busy}
      />
    </DialogShell>
  );
}

export function EmployeeDevicesDialog({
  t,
  isLight,
  employeeName,
  employeeActive,
  devices,
  assignedDeviceIds,
  busy,
  serverError,
  onCancel,
  onSubmit,
}: {
  t: T;
  isLight: boolean;
  employeeName: string;
  employeeActive: boolean;
  devices: PortalDeviceManagementDevice[];
  assignedDeviceIds: string[];
  busy: boolean;
  serverError: string | null;
  onCancel: () => void;
  onSubmit: (desiredDeviceIds: string[]) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(assignedDeviceIds));
  const assigned = new Set(assignedDeviceIds);
  // Licensed active devices plus any device that is still assigned (so it can be removed).
  const visible = devices.filter((d) => isAssignableDevice(d) || assigned.has(d.id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <DialogShell
      title={t.dialogDevicesTitle}
      isLight={isLight}
      busy={busy}
      error={serverError}
      onCancel={onCancel}
      cancelLabel={t.cancel}
      footer={
        <>
          <button type="button" className={portalSecondaryCta(isLight)} onClick={onCancel} disabled={busy}>
            {t.cancel}
          </button>
          <button
            type="button"
            className={portalPrimaryCta()}
            onClick={() => onSubmit([...selected])}
            disabled={busy}
          >
            {busy ? t.saving : t.devicesSave}
          </button>
        </>
      }
    >
      <p className="portal-employee-hint">
        {t.dialogDevicesDescription.replace("{{name}}", "⁨" + employeeName + "⁩")}
      </p>
      {!employeeActive ? <p className="portal-employee-hint">{t.errorEmployeeInactive}</p> : null}
      {visible.length === 0 ? (
        <p className="portal-employee-hint">{t.devicesNoAssignable}</p>
      ) : (
        <ul className="portal-employee-device-list">
          {visible.map((d) => {
            const assignable = isAssignableDevice(d) && employeeActive;
            const checked = selected.has(d.id);
            // A non-assignable device can only be unassigned, never newly assigned.
            const disabled = busy || (!assignable && !assigned.has(d.id));
            return (
              <li key={d.id}>
                <label className="portal-employee-device-option">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggle(d.id)}
                  />
                  <span>
                    <bdi>{deviceDisplayLabel(d.name, d.stationCode, t.unnamedDevice)}</bdi>
                  </span>
                  {!isAssignableDevice(d) ? (
                    <span className="portal-employee-muted">{t.deviceNotAssignableHint}</span>
                  ) : null}
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </DialogShell>
  );
}
