import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Plus, X } from "lucide-react";

import type { CatalogCategory } from "../../lib/products/portalProductApi";
import { portalInputClass, portalPrimaryCta, portalSecondaryCta, portalSectionLabel } from "../../lib/portalUi";

type Labels = {
  title: string;
  empty: string;
  name: string;
  add: string;
  save: string;
  saving: string;
  cancel: string;
  edit: string;
  errorName: string;
};

type CategoryManagerDialogProps = {
  open: boolean;
  categories: CatalogCategory[];
  error: string | null;
  busy: boolean;
  isLight: boolean;
  labels: Labels;
  onCancel: () => void;
  onCreate: (name: string) => Promise<unknown>;
  onRename: (id: string, name: string) => Promise<unknown>;
};

export function CategoryManagerDialog({
  open,
  categories,
  error,
  busy,
  isLight,
  labels,
  onCancel,
  onCreate,
  onRename,
}: CategoryManagerDialogProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setEditingId(null);
    setLocalError(null);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  const submit = async () => {
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setLocalError(labels.errorName);
      return;
    }
    setLocalError(null);
    if (editingId) {
      await onRename(editingId, trimmed);
    } else {
      await onCreate(trimmed);
    }
    setName("");
    setEditingId(null);
  };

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
          <h2 id={titleId}>{labels.title}</h2>
          <button type="button" className="portal-channel-icon-btn" onClick={onCancel} disabled={busy}>
            <X size={18} />
          </button>
        </header>
        <div className="portal-product-dialog-body">
          {error || localError ? (
            <p className="portal-product-form-error">{localError ?? error}</p>
          ) : null}
          {categories.length === 0 ? <p className="portal-product-hint">{labels.empty}</p> : null}
          <ul className="portal-product-category-list">
            {categories.map((category) => (
              <li key={category.id}>
                <span>{category.name}</span>
                <button
                  type="button"
                  className="portal-channel-btn-secondary"
                  disabled={busy}
                  onClick={() => {
                    setEditingId(category.id);
                    setName(category.name);
                    setLocalError(null);
                  }}
                >
                  <Pencil size={14} />
                  {labels.edit}
                </button>
              </li>
            ))}
          </ul>
          <label className={portalSectionLabel(isLight)} htmlFor="catalog-category-name">
            {labels.name}
          </label>
          <input
            id="catalog-category-name"
            className={portalInputClass(isLight)}
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <footer className="portal-product-dialog-foot">
          <button type="button" className={portalSecondaryCta(isLight)} onClick={onCancel} disabled={busy}>
            {labels.cancel}
          </button>
          <button type="button" className={portalPrimaryCta()} onClick={() => void submit()} disabled={busy}>
            {busy ? labels.saving : editingId ? labels.save : labels.add}
            {!busy && !editingId ? <Plus size={16} /> : null}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
