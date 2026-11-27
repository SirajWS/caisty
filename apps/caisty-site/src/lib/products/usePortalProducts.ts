import { useCallback, useEffect, useRef, useState } from "react";

import { fetchPortalBusiness } from "../portalApi";
import {
  activatePortalCatalogProduct,
  createPortalCatalogCategory,
  createPortalCatalogProduct,
  deactivatePortalCatalogProduct,
  fetchPortalCatalogCategories,
  fetchPortalCatalogProducts,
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
  const savingRef = useRef(false);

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
      if (!beginSave()) return null;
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
      } finally {
        endSave();
      }
    },
    [],
  );

  const setProductActive = useCallback(async (id: string, active: boolean) => {
    if (!beginSave()) return null;
    try {
      const saved = active
        ? await activatePortalCatalogProduct(id)
        : await deactivatePortalCatalogProduct(id);
      setProducts((prev) =>
        (prev ?? []).map((row) => (row.id === saved.id ? saved : row)),
      );
      return saved;
    } finally {
      endSave();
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
    reload,
    saveProduct,
    setProductActive,
    saveCategory,
  };
}
