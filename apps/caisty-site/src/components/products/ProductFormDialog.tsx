import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";

import type {
  CatalogAvailabilityMode,
  CatalogCategory,
  CatalogProduct,
} from "../../lib/products/portalProductApi";
import type { PortalDeviceManagementDevice } from "../../lib/devices/portalDeviceApi";
import { PORTAL_BASE_UNIT_IDS } from "../../lib/products/catalogBaseUnits";
import { resizePickedCatalogImage } from "../../lib/products/catalogImageResize";
import {
  formatPriceInputFromMinor,
  formatTaxRateBpsInput,
  isHttpImageUrl,
  parseTaxPercentToBps,
  resolveSubmitPriceCents,
} from "../../lib/products/catalogPrice";
import { portalInputClass, portalPrimaryCta, portalSecondaryCta, portalSectionLabel } from "../../lib/portalUi";
import { ProductImage } from "./ProductImage";

export type ProductFormValues = {
  name: string;
  description: string;
  price: string;
  categoryId: string;
  imageUrl: string;
  taxPercent: string;
  baseUnit: string;
  saleUnitLabel: string;
  active: boolean;
  availabilityMode: CatalogAvailabilityMode;
  assignedDeviceIds: string[];
};

export function emptyProductForm(categoryId = ""): ProductFormValues {
  return {
    name: "",
    description: "",
    price: "",
    categoryId,
    imageUrl: "",
    taxPercent: "",
    baseUnit: "piece",
    saleUnitLabel: "",
    active: true,
    availabilityMode: "all_devices",
    assignedDeviceIds: [],
  };
}

export function productToFormValues(product: CatalogProduct): ProductFormValues {
  return {
    name: product.name,
    description: product.description ?? "",
    price: formatPriceInputFromMinor(product.priceCents, product.currency),
    categoryId: product.category.id,
    imageUrl: product.imageUrl ?? "",
    taxPercent: formatTaxRateBpsInput(product.taxRateBps),
    baseUnit: product.baseUnit ?? "",
    saleUnitLabel: product.saleUnitLabel ?? "",
    active: product.status !== "inactive",
    availabilityMode: product.availabilityMode === "selected_devices" ? "selected_devices" : "all_devices",
    assignedDeviceIds: product.assignedDeviceIds ?? [],
  };
}

export type ProductFormLabels = {
  name: string;
  description: string;
  descriptionToggle: string;
  price: string;
  currency: string;
  category: string;
  newCategory: string;
  newCategoryPlaceholder: string;
  addCategory: string;
  image: string;
  imageHint: string;
  imageChoose: string;
  imageReplace: string;
  imageRemove: string;
  imageUploading: string;
  imageUrl: string;
  imageUrlHint: string;
  taxRate: string;
  baseUnit: string;
  saleUnitLabel: string;
  active: string;
  cancel: string;
  save: string;
  saving: string;
  errorName: string;
  errorPrice: string;
  errorCategory: string;
  errorImage: string;
  errorTax: string;
  errorCategoryName: string;
  baseUnitLabels: Record<string, string>;
  availability: string;
  availabilityAll: string;
  availabilitySelected: string;
  availabilityEmpty: string;
  availabilityHint: string;
  deviceStatusActive: string;
  deviceStatusBlocked: string;
};

type ProductFormDialogProps = {
  open: boolean;
  title: string;
  values: ProductFormValues;
  categories: CatalogCategory[];
  orgCurrency: string;
  error: string | null;
  busy: boolean;
  isLight: boolean;
  labels: ProductFormLabels;
  onChange: (next: ProductFormValues) => void;
  onCancel: () => void;
  onSave: () => void;
  onUploadImage: (dataUrl: string) => Promise<string>;
  onCreateCategory: (name: string) => Promise<CatalogCategory | null>;
  devices: PortalDeviceManagementDevice[];
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

export function validateProductForm(
  values: ProductFormValues,
  input: {
    originalPriceRaw: string | null;
    originalPriceCents: number | null;
    currency: string;
    labels: Pick<ProductFormLabels, "errorName" | "errorPrice" | "errorCategory" | "errorImage" | "errorTax">;
  },
): string | null {
  if (!values.name.trim()) return input.labels.errorName;
  if (!values.categoryId) return input.labels.errorCategory;
  const price = resolveSubmitPriceCents({
    raw: values.price,
    originalRaw: input.originalPriceRaw,
    originalPriceCents: input.originalPriceCents,
    currency: input.currency,
  });
  if (!price.ok) return input.labels.errorPrice;
  if (!isHttpImageUrl(values.imageUrl)) return input.labels.errorImage;
  const tax = parseTaxPercentToBps(values.taxPercent);
  if (!tax.ok) return input.labels.errorTax;
  return null;
}

export function ProductFormDialog({
  open,
  title,
  values,
  categories,
  orgCurrency,
  error,
  busy,
  isLight,
  labels,
  onChange,
  onCancel,
  onSave,
  onUploadImage,
  onCreateCategory,
  devices = [],
}: ProductFormDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadGen = useRef(0);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);

  const locked = busy || uploading || categoryBusy;

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setDescriptionOpen(Boolean(values.description.trim()));
    setNewCategoryOpen(false);
    setNewCategoryName("");
    setLocalPreview(null);
    setUploading(false);
    setImageError(null);
    uploadGen.current += 1;
    panelRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (locked) return;
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.hasAttribute("disabled"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, locked, onCancel]);

  const previewSrc = localPreview || (isHttpImageUrl(values.imageUrl) ? values.imageUrl : "");

  const pickImage = async (file: File | undefined) => {
    if (!file || uploading) return;
    const gen = ++uploadGen.current;
    setImageError(null);
    try {
      const resized = await resizePickedCatalogImage(file);
      if (gen !== uploadGen.current) return;
      setLocalPreview(resized);
      setUploading(true);
      const imageUrl = await onUploadImage(resized);
      if (gen !== uploadGen.current) return;
      onChange({ ...valuesRef.current, imageUrl });
      setLocalPreview(null);
    } catch (err) {
      if (gen !== uploadGen.current) return;
      setImageError(err instanceof Error && err.message ? err.message : labels.errorImage);
    } finally {
      if (gen === uploadGen.current) setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const createCategory = async () => {
    const name = newCategoryName.trim();
    if (!name) {
      setImageError(null);
      return;
    }
    if (categoryBusy) return;
    setCategoryBusy(true);
    try {
      const created = await onCreateCategory(name);
      if (!created) return;
      onChange({ ...valuesRef.current, categoryId: created.id });
      setNewCategoryOpen(false);
      setNewCategoryName("");
    } finally {
      setCategoryBusy(false);
    }
  };

  if (!open) return null;

  return createPortal(
    <div className="portal-product-dialog-root" role="presentation">
      <button
        type="button"
        className="portal-product-dialog-backdrop"
        aria-label={labels.cancel}
        disabled={locked}
        onClick={() => {
          if (!locked) onCancel();
        }}
      />
      <div
        ref={panelRef}
        className={`portal-product-dialog ${isLight ? "is-light" : "is-dark"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="portal-product-dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="portal-channel-icon-btn"
            onClick={onCancel}
            disabled={locked}
            aria-label={labels.cancel}
          >
            <X size={18} />
          </button>
        </header>
        <div className="portal-product-dialog-body">
          {error ? <p className="portal-product-form-error">{error}</p> : null}
          {imageError ? <p className="portal-product-form-error">{imageError}</p> : null}

          <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-name">
            {labels.name}
          </label>
          <input
            id="catalog-product-name"
            className={portalInputClass(isLight)}
            value={values.name}
            disabled={locked}
            onChange={(e) => onChange({ ...values, name: e.target.value })}
          />

          <div className="portal-product-category-row">
            <div className="portal-product-category-select">
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-category">
                {labels.category}
              </label>
              <select
                id="catalog-product-category"
                className={portalInputClass(isLight)}
                value={values.categoryId}
                disabled={locked}
                onChange={(e) => onChange({ ...values, categoryId: e.target.value })}
              >
                <option value="" />
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className={portalSecondaryCta(isLight)}
              disabled={locked}
              onClick={() => setNewCategoryOpen((openNow) => !openNow)}
            >
              {labels.newCategory}
            </button>
          </div>
          {newCategoryOpen ? (
            <div className="portal-product-new-category">
              <input
                className={portalInputClass(isLight)}
                value={newCategoryName}
                disabled={locked}
                placeholder={labels.newCategoryPlaceholder}
                aria-label={labels.newCategoryPlaceholder}
                onChange={(e) => setNewCategoryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void createCategory();
                  }
                }}
              />
              <button
                type="button"
                className={portalSecondaryCta(isLight)}
                disabled={locked || !newCategoryName.trim()}
                onClick={() => void createCategory()}
              >
                {labels.addCategory}
              </button>
            </div>
          ) : null}

          <div className="portal-product-form-grid portal-product-form-grid--equal">
            <div>
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-price">
                {labels.price}
                {orgCurrency ? ` (${orgCurrency})` : ""}
              </label>
              <input
                id="catalog-product-price"
                className={portalInputClass(isLight)}
                inputMode="decimal"
                value={values.price}
                disabled={locked}
                onChange={(e) => onChange({ ...values, price: e.target.value })}
              />
            </div>
            <div>
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-tax">
                {labels.taxRate}
              </label>
              <input
                id="catalog-product-tax"
                className={portalInputClass(isLight)}
                inputMode="decimal"
                value={values.taxPercent}
                disabled={locked}
                onChange={(e) => onChange({ ...values, taxPercent: e.target.value })}
              />
            </div>
          </div>

          <div className="portal-product-form-grid portal-product-form-grid--equal">
            <div>
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-base-unit">
                {labels.baseUnit}
              </label>
              <select
                id="catalog-product-base-unit"
                className={portalInputClass(isLight)}
                value={values.baseUnit}
                disabled={locked}
                onChange={(e) => onChange({ ...values, baseUnit: e.target.value })}
              >
                <option value="" />
                {values.baseUnit &&
                !(PORTAL_BASE_UNIT_IDS as readonly string[]).includes(values.baseUnit) ? (
                  <option value={values.baseUnit}>{values.baseUnit}</option>
                ) : null}
                {PORTAL_BASE_UNIT_IDS.map((id) => (
                  <option key={id} value={id}>
                    {labels.baseUnitLabels[id] ?? id}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-sale-unit">
                {labels.saleUnitLabel}
              </label>
              <input
                id="catalog-product-sale-unit"
                className={portalInputClass(isLight)}
                value={values.saleUnitLabel}
                disabled={locked}
                onChange={(e) => onChange({ ...values, saleUnitLabel: e.target.value })}
              />
            </div>
          </div>

          <span className={portalSectionLabel(isLight)}>{labels.image}</span>
          <div className="portal-product-image-row">
            <div className="portal-product-image-preview">
              {localPreview ? (
                <img src={localPreview} alt="" className="portal-product-thumb" />
              ) : (
                <ProductImage src={previewSrc || null} alt="" />
              )}
            </div>
            <div className="portal-product-image-actions">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="portal-product-file-input"
                disabled={locked}
                onChange={(e) => void pickImage(e.target.files?.[0])}
              />
              <button
                type="button"
                className={portalSecondaryCta(isLight)}
                disabled={locked}
                onClick={() => fileRef.current?.click()}
              >
                {uploading
                  ? labels.imageUploading
                  : previewSrc
                    ? labels.imageReplace
                    : labels.imageChoose}
              </button>
              {previewSrc ? (
                <button
                  type="button"
                  className={portalSecondaryCta(isLight)}
                  disabled={locked}
                  onClick={() => {
                    uploadGen.current += 1;
                    setLocalPreview(null);
                    setImageError(null);
                    onChange({ ...valuesRef.current, imageUrl: "" });
                  }}
                >
                  {labels.imageRemove}
                </button>
              ) : null}
              <p className="portal-product-hint">{labels.imageHint}</p>
            </div>
          </div>

          <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-image-url">
            {labels.imageUrl}
          </label>
          <input
            id="catalog-product-image-url"
            className={portalInputClass(isLight)}
            value={values.imageUrl}
            disabled={locked}
            placeholder="https://"
            onChange={(e) => {
              setLocalPreview(null);
              onChange({ ...values, imageUrl: e.target.value });
            }}
          />
          <p className="portal-product-hint">{labels.imageUrlHint}</p>

          <label className="portal-product-active">
            <input
              type="checkbox"
              checked={values.active}
              disabled={locked}
              onChange={(e) => onChange({ ...values, active: e.target.checked })}
            />
            <span>{labels.active}</span>
          </label>

          <span className={portalSectionLabel(isLight)}>{labels.availability}</span>
          <div className="portal-product-availability-modes">
            <label className="portal-product-active">
              <input
                type="radio"
                name="catalog-product-availability"
                checked={values.availabilityMode === "all_devices"}
                disabled={locked}
                onChange={() =>
                  onChange({ ...values, availabilityMode: "all_devices" })
                }
              />
              <span>{labels.availabilityAll}</span>
            </label>
            <label className="portal-product-active">
              <input
                type="radio"
                name="catalog-product-availability"
                checked={values.availabilityMode === "selected_devices"}
                disabled={locked}
                onChange={() =>
                  onChange({ ...values, availabilityMode: "selected_devices" })
                }
              />
              <span>{labels.availabilitySelected}</span>
            </label>
          </div>
          {values.availabilityMode === "selected_devices" ? (
            <div className="portal-product-device-list">
              {devices.filter((device) => device.lifecycleStatus !== "released" && device.lifecycleStatus !== "rejected").length === 0 ? (
                <p className="portal-product-hint">{labels.availabilityEmpty}</p>
              ) : (
                devices
                  .filter((device) => device.lifecycleStatus !== "released" && device.lifecycleStatus !== "rejected")
                  .map((device) => {
                    const assignable = device.lifecycleStatus === "active";
                    const checked = values.assignedDeviceIds.includes(device.id);
                    return (
                      <label key={device.id} className="portal-product-device-option">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked || !assignable}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...values.assignedDeviceIds, device.id]
                              : values.assignedDeviceIds.filter((id) => id !== device.id);
                            onChange({ ...values, assignedDeviceIds: next });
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
              <p className="portal-product-hint">{labels.availabilityHint}</p>
            </div>
          ) : null}

          <button
            type="button"
            className="portal-product-advanced-toggle"
            onClick={() => setDescriptionOpen((openNow) => !openNow)}
          >
            <ChevronDown size={16} className={descriptionOpen ? "is-open" : ""} />
            {labels.descriptionToggle}
          </button>
          {descriptionOpen ? (
            <div className="portal-product-advanced">
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-description">
                {labels.description}
              </label>
              <textarea
                id="catalog-product-description"
                className={portalInputClass(isLight)}
                rows={3}
                value={values.description}
                disabled={locked}
                onChange={(e) => onChange({ ...values, description: e.target.value })}
              />
            </div>
          ) : null}
        </div>
        <footer className="portal-product-dialog-foot">
          <button
            type="button"
            className={portalSecondaryCta(isLight)}
            onClick={onCancel}
            disabled={locked}
          >
            {labels.cancel}
          </button>
          <button
            type="button"
            className={portalPrimaryCta()}
            onClick={onSave}
            disabled={locked}
          >
            {busy ? labels.saving : labels.save}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
