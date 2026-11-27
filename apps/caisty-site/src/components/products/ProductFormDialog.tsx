import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";

import type { CatalogCategory, CatalogProduct } from "../../lib/products/portalProductApi";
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
};

export function emptyProductForm(categoryId = ""): ProductFormValues {
  return {
    name: "",
    description: "",
    price: "",
    categoryId,
    imageUrl: "",
    taxPercent: "",
    baseUnit: "",
    saleUnitLabel: "",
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
  };
}

type Labels = {
  name: string;
  description: string;
  price: string;
  currency: string;
  category: string;
  imageUrl: string;
  imageHint: string;
  taxRate: string;
  baseUnit: string;
  saleUnitLabel: string;
  advanced: string;
  cancel: string;
  save: string;
  saving: string;
  errorName: string;
  errorPrice: string;
  errorCategory: string;
  errorImage: string;
  errorTax: string;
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
  labels: Labels;
  onChange: (next: ProductFormValues) => void;
  onCancel: () => void;
  onSave: () => void;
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
    labels: Pick<Labels, "errorName" | "errorPrice" | "errorCategory" | "errorImage" | "errorTax">;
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
}: ProductFormDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setAdvancedOpen(false);
      panelRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (busy) return;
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
  }, [open, busy, onCancel]);

  if (!open) return null;

  return createPortal(
    <div className="portal-product-dialog-root" role="presentation">
      <button
        type="button"
        className="portal-product-dialog-backdrop"
        aria-label={labels.cancel}
        disabled={busy}
        onClick={() => {
          if (!busy) onCancel();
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
            disabled={busy}
            aria-label={labels.cancel}
          >
            <X size={18} />
          </button>
        </header>
        <div className="portal-product-dialog-body">
          {error ? <p className="portal-product-form-error">{error}</p> : null}
          <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-name">
            {labels.name}
          </label>
          <input
            id="catalog-product-name"
            className={portalInputClass(isLight)}
            value={values.name}
            disabled={busy}
            onChange={(e) => onChange({ ...values, name: e.target.value })}
          />
          <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-description">
            {labels.description}
          </label>
          <textarea
            id="catalog-product-description"
            className={portalInputClass(isLight)}
            rows={3}
            value={values.description}
            disabled={busy}
            onChange={(e) => onChange({ ...values, description: e.target.value })}
          />
          <div className="portal-product-form-grid">
            <div>
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-price">
                {labels.price}
              </label>
              <input
                id="catalog-product-price"
                className={portalInputClass(isLight)}
                inputMode="decimal"
                value={values.price}
                disabled={busy}
                onChange={(e) => onChange({ ...values, price: e.target.value })}
              />
            </div>
            <div>
              <span className={portalSectionLabel(isLight)}>{labels.currency}</span>
              <input
                className={portalInputClass(isLight)}
                value={orgCurrency}
                readOnly
                aria-readonly="true"
              />
            </div>
          </div>
          <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-category">
            {labels.category}
          </label>
          <select
            id="catalog-product-category"
            className={portalInputClass(isLight)}
            value={values.categoryId}
            disabled={busy}
            onChange={(e) => onChange({ ...values, categoryId: e.target.value })}
          >
            <option value="" />
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
          <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-image">
            {labels.imageUrl}
          </label>
          <input
            id="catalog-product-image"
            className={portalInputClass(isLight)}
            value={values.imageUrl}
            disabled={busy}
            placeholder="https://"
            onChange={(e) => onChange({ ...values, imageUrl: e.target.value })}
          />
          <p className="portal-product-hint">{labels.imageHint}</p>
          <div className="portal-product-image-preview">
            <ProductImage src={isHttpImageUrl(values.imageUrl) ? values.imageUrl : null} alt="" />
          </div>
          <button
            type="button"
            className="portal-product-advanced-toggle"
            onClick={() => setAdvancedOpen((openNow) => !openNow)}
          >
            <ChevronDown size={16} className={advancedOpen ? "is-open" : ""} />
            {labels.advanced}
          </button>
          {advancedOpen ? (
            <div className="portal-product-advanced">
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-tax">
                {labels.taxRate}
              </label>
              <input
                id="catalog-product-tax"
                className={portalInputClass(isLight)}
                inputMode="decimal"
                value={values.taxPercent}
                disabled={busy}
                onChange={(e) => onChange({ ...values, taxPercent: e.target.value })}
              />
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-base-unit">
                {labels.baseUnit}
              </label>
              <input
                id="catalog-product-base-unit"
                className={portalInputClass(isLight)}
                value={values.baseUnit}
                disabled={busy}
                onChange={(e) => onChange({ ...values, baseUnit: e.target.value })}
              />
              <label className={portalSectionLabel(isLight)} htmlFor="catalog-product-sale-unit">
                {labels.saleUnitLabel}
              </label>
              <input
                id="catalog-product-sale-unit"
                className={portalInputClass(isLight)}
                value={values.saleUnitLabel}
                disabled={busy}
                onChange={(e) => onChange({ ...values, saleUnitLabel: e.target.value })}
              />
            </div>
          ) : null}
        </div>
        <footer className="portal-product-dialog-foot">
          <button
            type="button"
            className={portalSecondaryCta(isLight)}
            onClick={onCancel}
            disabled={busy}
          >
            {labels.cancel}
          </button>
          <button type="button" className={portalPrimaryCta()} onClick={onSave} disabled={busy}>
            {busy ? labels.saving : labels.save}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
