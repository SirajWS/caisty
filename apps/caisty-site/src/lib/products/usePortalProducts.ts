import { useCallback, useEffect, useRef, useState } from "react";

import { fetchPortalBusiness } from "../portalApi";
import {
  activatePortalCatalogProduct,
  createPortalCatalogCategory,
  createPortalCatalogProduct,
  deactivatePortalCatalogProduct,
  deletePortalCatalogProduct,
  fetchPortalCatalogCategories,
  fetchPortalCatalogProducts,
  PortalProductApiError,
  updatePortalCatalogCategory,
  updatePortalCatalogProduct,
  type CatalogCategory,
  type CatalogProduct,
  type CatalogProductWriteBody,
} from "./portalProductApi";

export function usePortalProducts() {
  const [products, setProducts] = useState<CatalogProduct[] | null>(null);
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [orgCurrency, setOrgCurrency] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyProductIds, setBusyProductIds] = useState<string[]>([]);
  const savingRef = useRef(false);
  const productBusyRef = useRef(new Set<string>());

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [productRows, categoryRows, business] = await Promise.all([
        fetchPortalCatalogProducts(),
        fetchPortalCatalogCategories(),
        fetchPortalBusiness(),
      ]);
      setProducts(productRows);
      setCategories(categoryRows);
      setOrgCurrency(business.currency);
    } catch (err) {
      setProducts(null);
      setError(err instanceof Error ? err.message : "Failed to load products.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const beginSave = () => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    return true;
  };

  const endSave = () => {
    savingRef.current = false;
    setSaving(false);
  };

  const saveProduct = useCallback(
    async (body: CatalogProductWriteBody, existingId?: string) => {
      if (existingId && !beginProductBusy(existingId)) return null;
      if (!beginSave()) {
        if (existingId) endProductBusy(existingId);
        return null;
      }
      try {
        const saved = existingId
          ? await updatePortalCatalogProduct(existingId, body)
          : await createPortalCatalogProduct(body);
        setProducts((prev) => {
          const current = prev ?? [];
          const next = current.filter((row) => row.id !== saved.id);
          return [...next, saved].sort((a, b) => a.name.localeCompare(b.name));
        });
        return saved;
      } catch (err) {
        if (
          existingId &&
          err instanceof PortalProductApiError &&
          err.code === "PRODUCT_DELETED"
        ) {
          removeDeletedProduct(existingId);
        }
        throw err;
      } finally {
        endSave();
        if (existingId) endProductBusy(existingId);
      }
    },
    [],
  );

  const beginProductBusy = (id: string) => {
    if (productBusyRef.current.has(id)) return false;
    productBusyRef.current.add(id);
    setBusyProductIds([...productBusyRef.current]);
    return true;
  };

  const endProductBusy = (id: string) => {
    productBusyRef.current.delete(id);
    setBusyProductIds([...productBusyRef.current]);
  };

  const removeDeletedProduct = (id: string) => {
    setProducts((prev) => (prev ?? []).filter((row) => row.id !== id));
  };

  const setProductActive = useCallback(async (id: string, active: boolean) => {
    if (!beginProductBusy(id)) return null;
    try {
      const saved = active
        ? await activatePortalCatalogProduct(id)
        : await deactivatePortalCatalogProduct(id);
      setProducts((prev) =>
        (prev ?? []).map((row) => (row.id === saved.id ? saved : row)),
      );
      return saved;
    } catch (err) {
      if (err instanceof PortalProductApiError && err.code === "PRODUCT_DELETED") {
        removeDeletedProduct(id);
      }
      throw err;
    } finally {
      endProductBusy(id);
    }
  }, []);

  const saveAvailability = useCallback(
    async (
      id: string,
      body: Pick<CatalogProductWriteBody, "availabilityMode" | "assignedDeviceIds" | "expectedUpdatedAt">,
    ) => {
      if (!beginProductBusy(id)) return null;
      try {
        const saved = await updatePortalCatalogProduct(id, body);
        setProducts((prev) =>
          (prev ?? []).map((row) => (row.id === saved.id ? saved : row)),
        );
        return saved;
      } catch (err) {
        if (err instanceof PortalProductApiError && err.code === "PRODUCT_DELETED") {
          removeDeletedProduct(id);
        }
        throw err;
      } finally {
        endProductBusy(id);
      }
    },
    [],
  );

  const deleteProduct = useCallback(async (id: string) => {
    if (!beginProductBusy(id)) return null;
    try {
      const deleted = await deletePortalCatalogProduct(id);
      removeDeletedProduct(deleted.id);
      return deleted;
    } finally {
      endProductBusy(id);
    }
  }, []);

  const saveCategory = useCallback(async (name: string, existingId?: string) => {
    if (!beginSave()) return null;
    try {
      const saved = existingId
        ? await updatePortalCatalogCategory(existingId, name)
        : await createPortalCatalogCategory(name);
      setCategories((prev) => {
        const next = prev.filter((row) => row.id !== saved.id);
        return [...next, saved].sort((a, b) => a.name.localeCompare(b.name));
      });
      if (existingId) {
        setProducts((prev) =>
          (prev ?? []).map((product) =>
            product.category.id === saved.id
              ? { ...product, category: { id: saved.id, name: saved.name } }
              : product,
          ),
        );
      }
      return saved;
    } finally {
      endSave();
    }
  }, []);

  return {
    products,
    categories,
    orgCurrency,
    loading,
    error,
    saving,
    busyProductIds,
    reload,
    saveProduct,
    setProductActive,
    saveAvailability,
    deleteProduct,
    saveCategory,
  };
}
