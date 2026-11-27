import { useEffect, useId, useRef, useState } from "react";

import type { PortalDeviceManagementDevice } from "../../lib/devices/portalDeviceApi";
import {
  availabilityDraftsEqual,
  availabilityWriteBody,
  productToAvailabilityDraft,
  type AvailabilityDraft,
} from "../../lib/products/productAvailabilityDraft";
import type { CatalogProduct } from "../../lib/products/portalProductApi";

export type ProductAvailabilitySelectorLabels = {
  all: string;
  selected: string;
  empty: string;
  hint: string;
  devicesUnavailable: string;
  cancel: string;
  save: string;
  saving: string;
  deviceStatusBlocked: string;
};

type ProductAvailabilitySelectorProps = {
  product: CatalogProduct;
  label: string;
  devices: PortalDeviceManagementDevice[];
  devicesError: boolean;
  busy: boolean;
  disabled: boolean;
  labels: ProductAvailabilitySelectorLabels;
  onSave: (body: ReturnType<typeof availabilityWriteBody>) => Promise<unknown>;
  devicesReady: boolean;
};

function selectableDevices(devices: PortalDeviceManagementDevice[]) {
  return devices.filter(
    (device) => device.lifecycleStatus !== "released" && device.lifecycleStatus !== "rejected",
  );
}

export function ProductAvailabilitySelector({
  product,
  label,
  devices,
  devicesError,
  busy,
  disabled,
  labels,
  onSave,
  devicesReady,
}: ProductAvailabilitySelectorProps) {
  const titleId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AvailabilityDraft>(() => productToAvailabilityDraft(product));
  const [error, setError] = useState<string | null>(null);
  const original = productToAvailabilityDraft(product);

  useEffect(() => {
    if (!open) setDraft(productToAvailabilityDraft(product));
  }, [product, open]);

  useEffect(() => {
    if (!open) return;
    function onDoc(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setError(null);
      }
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const listed = selectableDevices(devices);
  const dirty = !availabilityDraftsEqual(draft, original);

  return (
    <div className="portal-product-availability-selector" ref={wrapRef}>
      <button
        type="button"
        className="portal-product-availability-trigger"
        disabled={disabled || busy || !devicesReady}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setError(null);
          setDraft(productToAvailabilityDraft(product));
          setOpen((value) => !value);
        }}
      >
        {label}
      </button>
      {open ? (
        <div className="portal-product-availability-panel" role="dialog" aria-labelledby={titleId}>
          <p id={titleId} className="portal-product-availability-panel-title">
            {labels.selected}
          </p>
          {devicesError ? (
            <p className="portal-product-form-error">{labels.devicesUnavailable}</p>
          ) : (
            <>
              <label className="portal-product-active">
                <input
                  type="radio"
                  name={`availability-${product.id}`}
                  checked={draft.mode === "all_devices"}
                  disabled={busy}
                  onChange={() => setDraft({ ...draft, mode: "all_devices" })}
                />
                <span>{labels.all}</span>
              </label>
              <label className="portal-product-active">
                <input
                  type="radio"
                  name={`availability-${product.id}`}
                  checked={draft.mode === "selected_devices"}
                  disabled={busy}
                  onChange={() => setDraft({ ...draft, mode: "selected_devices" })}
                />
                <span>{labels.selected}</span>
              </label>
              {draft.mode === "selected_devices" ? (
                <div className="portal-product-device-list">
                  {listed.length === 0 ? (
                    <p className="portal-product-hint">{labels.empty}</p>
                  ) : (
                    listed.map((device) => {
                      const assignable = device.lifecycleStatus === "active";
                      const checked = draft.assignedDeviceIds.includes(device.id);
                      return (
                        <label key={device.id} className="portal-product-device-option">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy || !assignable}
                            onChange={(event) => {
                              const next = event.target.checked
                                ? [...draft.assignedDeviceIds, device.id]
                                : draft.assignedDeviceIds.filter((id) => id !== device.id);
                              setDraft({ mode: "selected_devices", assignedDeviceIds: next });
                            }}
                          />
                          <span>
                            {device.name}
                            {device.type ? ` — ${device.type}` : ""}
                            {device.lifecycleStatus === "blocked"
                              ? ` (${labels.deviceStatusBlocked})`
                              : ""}
                          </span>
                        </label>
                      );
                    })
                  )}
                  <p className="portal-product-hint">{labels.hint}</p>
                </div>
              ) : null}
            </>
          )}
          {error ? <p className="portal-product-form-error">{error}</p> : null}
          <div className="portal-product-availability-actions">
            <button
              type="button"
              className="portal-channel-btn-secondary"
              disabled={busy}
              onClick={() => {
                setDraft(original);
                setError(null);
                setOpen(false);
              }}
            >
              {labels.cancel}
            </button>
            <button
              type="button"
              className="portal-channel-btn-primary"
              disabled={busy || devicesError || !dirty}
              onClick={() => {
                if (busy) return;
                void onSave(availabilityWriteBody(draft))
                  .then((saved) => {
                    if (!saved) return;
                    setError(null);
                    setOpen(false);
                  })
                  .catch((err: unknown) => {
                    setError(err instanceof Error ? err.message : labels.devicesUnavailable);
                  });
              }}
            >
              {busy ? labels.saving : labels.save}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
