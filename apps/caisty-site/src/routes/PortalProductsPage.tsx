import React from "react";
import { FolderTree, Plus, RefreshCw, Trash2 } from "lucide-react";

import { CategoryManagerDialog } from "../components/products/CategoryManagerDialog";
import {
  emptyProductForm,
  ProductFormDialog,
  productToFormValues,
  validateProductForm,
  type ProductFormValues,
} from "../components/products/ProductFormDialog";
import { ProductImage } from "../components/products/ProductImage";
import { ProductAvailabilitySelector } from "../components/products/ProductAvailabilitySelector";
import { DeviceConfirmDialog } from "../components/devices/DeviceConfirmDialog";
import { fetchPortalDeviceManagement, type PortalDeviceManagementDevice } from "../lib/devices/portalDeviceApi";
import { PortalAuthError } from "../lib/portalApi";
import { useLanguage } from "../lib/LanguageContext";
import { getPortalTranslations } from "../lib/translations";
import { portalLicenseStatusBadge, portalPageShell, portalPageSubtitle, portalPageTitle } from "../lib/portalUi";
import {
  parseTaxPercentToBps,
  resolveSubmitPriceCents,
} from "../lib/products/catalogPrice";
import { deriveProductsPageState } from "../lib/products/deriveProductsPageState";
import {
  PortalProductApiError,
  uploadPortalCatalogImage,
  type CatalogProduct,
  type CatalogProductWriteBody,
} from "../lib/products/portalProductApi";
import { usePortalProducts } from "../lib/products/usePortalProducts";
import { useTheme } from "../lib/theme";
import type { Language } from "../lib/translations/types";

const PORTAL_INTL_LOCALE: Record<Language, string> = {
  en: "en-GB",
  de: "de-DE",
  fr: "fr-FR",
  ar: "ar",
  it: "it-IT",
  es: "es-ES",
  pt: "pt-PT",
};

function mapCatalogError(
  err: unknown,
  t: ReturnType<typeof getPortalTranslations>["products"],
  errors: ReturnType<typeof getPortalTranslations>["errors"],
): string {
  if (err instanceof PortalAuthError) return errors.sessionExpired;
  if (err instanceof PortalProductApiError && err.code === "CATEGORY_NAME_CONFLICT") {
    return t.errorCategoryConflict;
  }
  if (err instanceof PortalProductApiError && err.code === "PRODUCT_DELETED") {
    return t.errorProductDeleted;
  }
  if (err instanceof Error && err.message) return err.message;
  return t.actionError;
}

export default function PortalProductsPage() {
  const { language } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === "light";
  const translations = getPortalTranslations(language);
  const t = translations.products;
  const mgmt = usePortalProducts();

  const [search, setSearch] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [status, setStatus] = React.useState<"all" | "active" | "inactive">("all");
  const [deviceFilter, setDeviceFilter] = React.useState("");
  const [devices, setDevices] = React.useState<PortalDeviceManagementDevice[]>([]);
  const [devicesReady, setDevicesReady] = React.useState(false);
  const [devicesError, setDevicesError] = React.useState(false);
  const [pendingDelete, setPendingDelete] = React.useState<CatalogProduct | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [formValues, setFormValues] = React.useState<ProductFormValues>(emptyProductForm());
  const [editing, setEditing] = React.useState<CatalogProduct | null>(null);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [categoryOpen, setCategoryOpen] = React.useState(false);
  const [categoryError, setCategoryError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const locale = PORTAL_INTL_LOCALE[language];
  const orgCurrency = mgmt.orgCurrency ?? "";

  React.useEffect(() => {
    let cancelled = false;
    void fetchPortalDeviceManagement()
      .then((payload) => {
        if (cancelled) return;
        setDevices(payload.devices);
        setDevicesError(false);
        setDevicesReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setDevices([]);
        setDevicesError(true);
        setDevicesReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const page = deriveProductsPageState({
    loading: mgmt.loading,
    error: mgmt.error,
    products: mgmt.products,
    categories: mgmt.categories,
    search,
    categoryId,
    status,
    deviceFilter,
    locale,
    availabilityLabels: {
      all: t.availabilityAll,
      none: t.availabilityNone,
      selectedCount: t.availabilitySelectedCount,
    },
  });

  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 4000);
  };

  const openCreate = () => {
    setEditing(null);
    setFormValues(emptyProductForm(mgmt.categories[0]?.id ?? ""));
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (product: CatalogProduct) => {
    setEditing(product);
    setFormValues(productToFormValues(product));
    setFormError(null);
    setFormOpen(true);
  };

  const saveForm = async () => {
    if (mgmt.saving) return;
    const currency = editing?.currency || orgCurrency;
    const validation = validateProductForm(formValues, {
      originalPriceRaw: editing ? productToFormValues(editing).price : null,
      originalPriceCents: editing?.priceCents ?? null,
      currency,
      labels: {
        errorName: t.errorName,
        errorPrice: t.errorPrice,
        errorCategory: t.errorCategory,
        errorImage: t.errorImage,
        errorTax: t.errorTax,
      },
    });
    if (validation) {
      setFormError(validation);
      return;
    }
    const price = resolveSubmitPriceCents({
      raw: formValues.price,
      originalRaw: editing ? productToFormValues(editing).price : null,
      originalPriceCents: editing?.priceCents ?? null,
      currency,
    });
    if (!price.ok) {
      setFormError(t.errorPrice);
      return;
    }
    const tax = parseTaxPercentToBps(formValues.taxPercent);
    if (!tax.ok) {
      setFormError(t.errorTax);
      return;
    }

    const originalPriceRaw = editing ? productToFormValues(editing).price : null;
    const originalAvailability = editing ? productToFormValues(editing) : null;
    const availabilityChanged =
      !originalAvailability ||
      originalAvailability.availabilityMode !== formValues.availabilityMode ||
      originalAvailability.assignedDeviceIds.slice().sort().join(" ") !==
        formValues.assignedDeviceIds.slice().sort().join(" ");
    const body: CatalogProductWriteBody = {
      name: formValues.name.trim(),
      description: formValues.description.trim() ? formValues.description.trim() : null,
      categoryId: formValues.categoryId,
      imageUrl: formValues.imageUrl.trim() ? formValues.imageUrl.trim() : null,
      taxRateBps: tax.taxRateBps,
      baseUnit: formValues.baseUnit.trim() ? formValues.baseUnit.trim() : null,
      saleUnitLabel: formValues.saleUnitLabel.trim() ? formValues.saleUnitLabel.trim() : null,
      status: formValues.active ? "active" : "inactive",
    };
    if (editing?.updatedAt) {
      body.expectedUpdatedAt = editing.updatedAt;
    }
    if (availabilityChanged) {
      body.availabilityMode = formValues.availabilityMode;
      body.assignedDeviceIds =
        formValues.availabilityMode === "selected_devices" ? formValues.assignedDeviceIds : [];
    }
    if (!editing || formValues.price.trim() !== (originalPriceRaw ?? "")) {
      body.priceCents = price.priceCents;
    }

    try {
      const saved = await mgmt.saveProduct(body, editing?.id);
      if (!saved) return;
      setFormOpen(false);
      showToast(editing ? t.toastUpdated : t.toastCreated);
    } catch (err) {
      setFormError(mapCatalogError(err, t, translations.errors));
    }
  };

  const toggleActive = async (product: CatalogProduct) => {
    try {
      const saved = await mgmt.setProductActive(product.id, product.status !== "active");
      if (!saved) return;
      showToast(saved.status === "active" ? t.toastActivated : t.toastDeactivated);
    } catch (err) {
      showToast(mapCatalogError(err, t, translations.errors));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleteError(null);
    try {
      const deleted = await mgmt.deleteProduct(pendingDelete.id);
      if (!deleted) return;
      setPendingDelete(null);
      if (editing?.id === pendingDelete.id) {
        setFormOpen(false);
        setEditing(null);
      }
      showToast(t.toastDeleted);
    } catch (err) {
      setDeleteError(mapCatalogError(err, t, translations.errors));
    }
  };

  const rowBusy = (id: string) => mgmt.busyProductIds.includes(id);

  return (
    <div className={`${portalPageShell()} portal-products-page`}>
      <header className="portal-channels-header">
        <div>
          <h1 className={portalPageTitle(isLight)}>{t.title}</h1>
          <p className={portalPageSubtitle(isLight)}>{t.subtitle}</p>
        </div>
        <div className="portal-channels-actions">
          <button
            type="button"
            className="portal-channel-btn-secondary"
            onClick={() => void mgmt.reload()}
            disabled={mgmt.loading}
          >
            <RefreshCw size={16} />
            <span>{page.kind === "error" ? t.retry : t.refresh}</span>
          </button>
          <button
            type="button"
            className="portal-channel-btn-secondary"
            onClick={() => {
              setCategoryError(null);
              setCategoryOpen(true);
            }}
          >
            <FolderTree size={16} />
            <span>{t.manageCategories}</span>
          </button>
          <button
            type="button"
            className="portal-channel-btn-primary"
            onClick={openCreate}
            disabled={mgmt.saving}
          >
            <Plus size={16} />
            <span>{t.addProduct}</span>
          </button>
        </div>
      </header>

      {toast ? <div className="portal-channel-toast">{toast}</div> : null}

      <div className="portal-product-filters">
        <input
          className="portal-product-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t.searchPlaceholder}
          aria-label={t.searchPlaceholder}
        />
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          aria-label={t.filterCategory}
        >
          <option value="">{t.filterCategoryAll}</option>
          {mgmt.categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
          aria-label={t.filterStatus}
        >
          <option value="all">{t.filterStatusAll}</option>
          <option value="active">{t.statusActive}</option>
          <option value="inactive">{t.statusInactive}</option>
        </select>
        <select
          value={deviceFilter}
          onChange={(e) => setDeviceFilter(e.target.value)}
          aria-label={t.filterDevice}
        >
          <option value="">{t.filterDeviceAll}</option>
          <option value="all_devices">{t.availabilityAll}</option>
          {devices
            .filter((device) => device.lifecycleStatus !== "released" && device.lifecycleStatus !== "rejected")
            .map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
                {device.type ? ` — ${device.type}` : ""}
              </option>
            ))}
        </select>
      </div>

      {page.kind === "loading" ? (
        <div className="portal-channel-state">{t.loading}</div>
      ) : page.kind === "error" ? (
        <div className="portal-channel-alert">
          {page.error}
          <button type="button" className="portal-channel-link-btn" onClick={() => void mgmt.reload()}>
            {t.retry}
          </button>
        </div>
      ) : page.kind === "empty" ? (
        <div className="portal-channel-empty">
          <h2>{t.emptyTitle}</h2>
          <p>{t.emptyText}</p>
          <button type="button" className="portal-channel-btn-primary" onClick={openCreate}>
            {t.addProduct}
          </button>
        </div>
      ) : page.kind === "no_matches" ? (
        <div className="portal-channel-empty">
          <h2>{t.noMatchesTitle}</h2>
          <p>{t.noMatchesText}</p>
        </div>
      ) : (
        <div className="portal-table-wrapper">
          <p className="portal-product-count">
            {t.countLabel
              .replace("{{visible}}", String(page.visibleCount))
              .replace("{{total}}", String(page.catalogCount))}
          </p>
          <table className="portal-table">
            <thead>
              <tr>
                <th>{t.colImage}</th>
                <th>{t.colName}</th>
                <th>{t.colCategory}</th>
                <th>{t.colPrice}</th>
                <th>{t.colCurrency}</th>
                <th>{t.colStatus}</th>
                <th>{t.colAvailability}</th>
                <th>{t.colActions}</th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row) => (
                <tr key={row.id}>
                  <td data-label={t.colImage}>
                    <ProductImage src={row.imageUrl} alt="" />
                  </td>
                  <td data-label={t.colName}>
                    <div className="portal-product-name">{row.name}</div>
                    {row.description ? (
                      <div className="portal-product-description">{row.description}</div>
                    ) : null}
                  </td>
                  <td data-label={t.colCategory}>{row.categoryName}</td>
                  <td data-label={t.colPrice}>{row.priceLabel}</td>
                  <td data-label={t.colCurrency}>{row.currency}</td>
                  <td data-label={t.colStatus}>
                    <span className={portalLicenseStatusBadge(row.status, isLight)}>
                      {row.status === "active" ? t.statusActive : t.statusInactive}
                    </span>
                  </td>
                  <td data-label={t.colAvailability}>
                    {(() => {
                      const product = (mgmt.products ?? []).find((item) => item.id === row.id);
                      if (!product) return row.availabilityLabel;
                      return (
                        <ProductAvailabilitySelector
                          product={product}
                          label={row.availabilityLabel}
                          devices={devices}
                          devicesError={devicesError}
                          devicesReady={devicesReady}
                          busy={rowBusy(product.id)}
                          disabled={mgmt.saving}
                          labels={{
                            all: t.formAvailabilityAll,
                            selected: t.formAvailabilitySelected,
                            empty: t.availabilityEmpty,
                            hint: t.availabilityHint,
                            devicesUnavailable: t.errorDevicesUnavailable,
                            cancel: t.cancel,
                            save: t.save,
                            saving: t.saving,
                            deviceStatusBlocked: t.deviceStatusBlocked,
                          }}
                          onSave={async (body) => {
                            const saved = await mgmt.saveAvailability(product.id, {
                              ...body,
                              expectedUpdatedAt: product.updatedAt,
                            });
                            if (!saved) return saved;
                            if (editing?.id === saved.id) {
                              setEditing(saved);
                              setFormValues((prev) => ({
                                ...prev,
                                availabilityMode:
                                  saved.availabilityMode === "selected_devices"
                                    ? "selected_devices"
                                    : "all_devices",
                                assignedDeviceIds: saved.assignedDeviceIds ?? [],
                              }));
                            }
                            showToast(t.toastAvailabilityUpdated);
                            return saved;
                          }}
                        />
                      );
                    })()}
                  </td>
                  <td className="portal-table-actions" data-label={t.colActions}>
                    <button
                      type="button"
                      className="portal-channel-btn-secondary"
                      onClick={() => {
                        const product = (mgmt.products ?? []).find((item) => item.id === row.id);
                        if (product) openEdit(product);
                      }}
                    >
                      {t.edit}
                    </button>
                    <button
                      type="button"
                      className="portal-channel-btn-secondary"
                      disabled={rowBusy(row.id) || mgmt.saving}
                      onClick={() => {
                        const product = (mgmt.products ?? []).find((item) => item.id === row.id);
                        if (product) void toggleActive(product);
                      }}
                    >
                      {row.status === "active" ? t.deactivate : t.activate}
                    </button>
                    <button
                      type="button"
                      className="portal-channel-btn-secondary portal-product-delete-btn"
                      aria-label={t.delete}
                      disabled={rowBusy(row.id) || mgmt.saving}
                      onClick={() => {
                        const product = (mgmt.products ?? []).find((item) => item.id === row.id);
                        if (!product) return;
                        setDeleteError(null);
                        setPendingDelete(product);
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ProductFormDialog
        open={formOpen}
        title={editing ? t.editProduct : t.addProduct}
        values={formValues}
        categories={mgmt.categories}
        devices={devices}
        orgCurrency={orgCurrency}
        error={formError}
        busy={mgmt.saving}
        isLight={isLight}
        labels={{
          name: t.formName,
          description: t.formDescription,
          descriptionToggle: t.formDescriptionToggle,
          price: t.formPrice,
          currency: t.formCurrency,
          category: t.formCategory,
          newCategory: t.formNewCategory,
          newCategoryPlaceholder: t.formNewCategoryPlaceholder,
          addCategory: t.addCategory,
          image: t.formImage,
          imageHint: t.formImageHint,
          imageChoose: t.formImageChoose,
          imageReplace: t.formImageReplace,
          imageRemove: t.formImageRemove,
          imageUploading: t.formImageUploading,
          imageUrl: t.formImageUrl,
          imageUrlHint: t.formImageUrlHint,
          taxRate: t.formTaxRate,
          baseUnit: t.formBaseUnit,
          saleUnitLabel: t.formSaleUnit,
          active: t.formActive,
          availability: t.formAvailability,
          availabilityAll: t.formAvailabilityAll,
          availabilitySelected: t.formAvailabilitySelected,
          availabilityEmpty: t.availabilityEmpty,
          availabilityHint: t.availabilityHint,
          deviceStatusActive: t.deviceStatusActive,
          deviceStatusBlocked: t.deviceStatusBlocked,
          cancel: t.cancel,
          save: t.save,
          saving: t.saving,
          errorName: t.errorName,
          errorPrice: t.errorPrice,
          errorCategory: t.errorCategory,
          errorImage: t.errorImage,
          errorTax: t.errorTax,
          errorCategoryName: t.errorCategoryName,
          baseUnitLabels: {
            piece: t.unitPiece,
            gram: t.unitGram,
            kilogram: t.unitKilogram,
            milliliter: t.unitMilliliter,
            liter: t.unitLiter,
            meter: t.unitMeter,
            square_meter: t.unitSquareMeter,
            hour: t.unitHour,
          },
        }}
        onChange={setFormValues}
        onCancel={() => {
          if (mgmt.saving) return;
          setFormOpen(false);
        }}
        onSave={() => void saveForm()}
        onUploadImage={async (dataUrl) => {
          const uploaded = await uploadPortalCatalogImage(dataUrl);
          return uploaded.imageUrl;
        }}
        onCreateCategory={async (name) => {
          try {
            const saved = await mgmt.saveCategory(name);
            if (saved) showToast(t.toastCategoryCreated);
            return saved;
          } catch (err) {
            setFormError(mapCatalogError(err, t, translations.errors));
            return null;
          }
        }}
      />

      <CategoryManagerDialog
        open={categoryOpen}
        categories={mgmt.categories}
        error={categoryError}
        busy={mgmt.saving}
        isLight={isLight}
        labels={{
          title: t.categoriesTitle,
          empty: t.categoriesEmpty,
          name: t.formCategory,
          add: t.addCategory,
          save: t.save,
          saving: t.saving,
          cancel: t.cancel,
          edit: t.edit,
          errorName: t.errorCategoryName,
        }}
        onCancel={() => {
          if (mgmt.saving) return;
          setCategoryOpen(false);
        }}
        onCreate={async (name) => {
          try {
            const saved = await mgmt.saveCategory(name);
            if (saved) showToast(t.toastCategoryCreated);
          } catch (err) {
            setCategoryError(mapCatalogError(err, t, translations.errors));
          }
        }}
        onRename={async (id, name) => {
          try {
            const saved = await mgmt.saveCategory(name, id);
            if (saved) showToast(t.toastCategoryUpdated);
          } catch (err) {
            setCategoryError(mapCatalogError(err, t, translations.errors));
          }
        }}
      />

      <DeviceConfirmDialog
        open={Boolean(pendingDelete)}
        title={t.deleteTitle}
        description={t.deleteDescription.replace("{{name}}", pendingDelete?.name ?? "")}
        notice={t.deleteNotice}
        cancelLabel={t.cancel}
        confirmLabel={t.deleteConfirm}
        variant="destructive"
        busy={Boolean(pendingDelete && rowBusy(pendingDelete.id))}
        error={deleteError}
        media={
          pendingDelete ? (
            <ProductImage src={pendingDelete.imageUrl} alt={pendingDelete.name} />
          ) : null
        }
        onCancel={() => {
          if (pendingDelete && rowBusy(pendingDelete.id)) return;
          setPendingDelete(null);
          setDeleteError(null);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
