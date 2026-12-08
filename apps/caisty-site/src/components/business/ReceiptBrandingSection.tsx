/**
 * RECEIPT.BRANDING.CLOUD.1 — organization-wide receipt branding (owner only).
 *
 * Two-step save: new images are prepared (validated / optimized) in the
 * browser, uploaded as content-addressed assets, then the branding is saved
 * with `expectedVersion`. A 409 never overwrites the other change: the form
 * keeps the user's edits and offers to load the latest version.
 */
import React from "react";
import {
  fetchPortalReceiptAsset,
  fetchPortalReceiptBranding,
  savePortalReceiptBranding,
  uploadPortalReceiptBrandingAsset,
  PortalReceiptBrandingError,
  type PortalReceiptBranding,
} from "../../lib/portalApi";
import type { PortalTranslations } from "../../lib/translations/portal";
import { portalInputClass, portalPrimaryCta, portalSecondaryCta, portalSectionLabel } from "../../lib/portalUi";
import {
  browserBrandingCodec,
  prepareBrandingImage,
  type BrandingImageKind,
  type PreparedBrandingImage,
} from "../../lib/receipts/brandingImage";
import {
  BRANDING_TEXT_MAX,
  EMPTY_SLOT,
  brandingSaveErrorMessage,
  brandingTextLength,
  brandingTextTooLong,
  buildBrandingSave,
  formFromBranding,
  formatBytes,
  imageRejectionMessage,
  isBrandingDirty,
  pendingUploads,
  type BrandingFormValue,
  type BrandingImageSlot,
} from "../../lib/receipts/brandingForm";

type LoadState = "loading" | "ready" | "error" | "forbidden" | "unavailable";
type SlotKey = "logo" | "footerImage";

function preparedNote(p: PreparedBrandingImage, tr: PortalTranslations["business"]["receiptBranding"]): string {
  const sizes = p.method === "original" ? formatBytes(p.byteSize) : `${formatBytes(p.originalByteSize)} → ${formatBytes(p.byteSize)}`;
  const method =
    p.method === "original"
      ? tr.noteOriginal
      : p.method === "resized"
        ? tr.noteResized.replace("{from}", `${p.originalWidth}×${p.originalHeight}`)
        : p.method === "lossless_reduced"
          ? tr.noteLossless
          : p.method === "webp"
            ? tr.noteWebp
            : tr.noteReencoded;
  return `${p.width}×${p.height} px · ${sizes} · ${method}`;
}

export function ReceiptBrandingSection({
  isLight,
  t,
  companyName,
}: {
  isLight: boolean;
  t: PortalTranslations;
  companyName: string;
}) {
  const tr = t.business.receiptBranding;
  const [loadState, setLoadState] = React.useState<LoadState>("loading");
  const [server, setServer] = React.useState<PortalReceiptBranding | null>(null);
  const [form, setForm] = React.useState<BrandingFormValue>(formFromBranding(null));
  const [processing, setProcessing] = React.useState<SlotKey | null>(null);
  const [slotError, setSlotError] = React.useState<Partial<Record<SlotKey, string>>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [conflict, setConflict] = React.useState(false);
  const logoInput = React.useRef<HTMLInputElement>(null);
  const footerInput = React.useRef<HTMLInputElement>(null);

  const applyServer = React.useCallback(async (branding: PortalReceiptBranding) => {
    setServer(branding);
    const next = formFromBranding(branding);
    setForm(next);
    // Load stored images for the preview (by reference, org-scoped).
    const load = async (slot: BrandingImageSlot): Promise<BrandingImageSlot> => {
      if (!slot.sha256) return slot;
      try {
        const asset = await fetchPortalReceiptAsset(slot.sha256);
        return { ...slot, dataUrl: asset.dataUrl };
      } catch {
        return slot; // reference kept; preview shows the image as not loaded
      }
    };
    const [logo, footerImage] = await Promise.all([load(next.logo), load(next.footerImage)]);
    setForm((cur) => ({
      ...cur,
      logo: cur.logo.sha256 === logo.sha256 && !cur.logo.prepared ? logo : cur.logo,
      footerImage: cur.footerImage.sha256 === footerImage.sha256 && !cur.footerImage.prepared ? footerImage : cur.footerImage,
    }));
  }, []);

  const reload = React.useCallback(async () => {
    setLoadState("loading");
    setError(null);
    setSuccess(null);
    setConflict(false);
    setSlotError({});
    try {
      const branding = await fetchPortalReceiptBranding();
      setLoadState("ready");
      await applyServer(branding);
    } catch (e) {
      const status = e instanceof PortalReceiptBrandingError ? e.status : 0;
      setLoadState(status === 403 ? "forbidden" : status === 503 ? "unavailable" : "error");
    }
  }, [applyServer]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const pickFile = async (kind: SlotKey, file: File | undefined) => {
    if (!file) return;
    setProcessing(kind);
    setSlotError((cur) => ({ ...cur, [kind]: undefined }));
    setSuccess(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const out = await prepareBrandingImage(bytes, kind as BrandingImageKind, browserBrandingCodec);
      if (!out.ok) {
        // Rejected: the previous image stays selected; nothing is dropped silently.
        setSlotError((cur) => ({ ...cur, [kind]: imageRejectionMessage(out.reason, tr) }));
        return;
      }
      setForm((cur) => ({ ...cur, [kind]: { sha256: out.sha256, dataUrl: out.dataUrl, prepared: out } }));
    } catch {
      setSlotError((cur) => ({ ...cur, [kind]: tr.errDecode }));
    } finally {
      setProcessing(null);
    }
  };

  const removeImage = (kind: SlotKey) => {
    setSlotError((cur) => ({ ...cur, [kind]: undefined }));
    setSuccess(null);
    setForm((cur) => ({ ...cur, [kind]: EMPTY_SLOT }));
  };

  const textInvalid = brandingTextTooLong(form.footerNote) || brandingTextTooLong(form.footerPromoText);
  const dirty = isBrandingDirty(server, form);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!server || saving || textInvalid) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      for (const prepared of pendingUploads(form)) {
        await uploadPortalReceiptBrandingAsset({ sha256: prepared.sha256, dataUrl: prepared.dataUrl });
      }
      const saved = await savePortalReceiptBranding(buildBrandingSave(server.version, form));
      setServer(saved);
      setConflict(false);
      setForm((cur) => ({
        ...cur,
        logo: { ...cur.logo, prepared: null },
        footerImage: { ...cur.footerImage, prepared: null },
      }));
      setSuccess(tr.saved.replace("{version}", String(saved.version)));
    } catch (err) {
      const e2 = err instanceof PortalReceiptBrandingError ? err : { status: 0, code: "network" };
      setError(brandingSaveErrorMessage(e2, tr));
      if (e2.status === 409) setConflict(true);
    } finally {
      setSaving(false);
    }
  };

  const shell = "dashboard-panel dashboard-panel--wide business-edit-form";
  if (loadState === "loading") {
    return (
      <section className={shell} aria-busy="true">
        <div className="h-40 rounded-lg animate-pulse dashboard-kpi--skeleton" />
      </section>
    );
  }
  if (loadState !== "ready" || !server) {
    const msg = loadState === "forbidden" ? tr.errForbidden : loadState === "unavailable" ? tr.errUnavailable : tr.errLoad;
    return (
      <section className={shell} data-testid="receipt-branding">
        <h2 className="dashboard-panel-title">{tr.title}</h2>
        <p className="dashboard-text-muted">{msg}</p>
      </section>
    );
  }

  const imageCard = (kind: SlotKey, title: string, hint: string, input: React.RefObject<HTMLInputElement | null>) => {
    const slot = form[kind];
    const pendingRemoval = !slot.sha256 && !!(server.configured && (kind === "logo" ? server.logoSha256 : server.footerImageSha256));
    return (
      <div className="business-form-field" data-testid={`receipt-branding-${kind}`}>
        <label className="business-form-label">{title}</label>
        <div
          className={`flex items-center justify-center rounded-lg border p-3 min-h-[96px] ${
            isLight ? "border-slate-200 bg-white" : "border-slate-700 bg-slate-900/40"
          }`}
        >
          {slot.dataUrl ? (
            <img src={slot.dataUrl} alt={title} className="max-h-28 max-w-full object-contain" />
          ) : (
            <span className="dashboard-text-muted text-xs">{slot.sha256 ? `${slot.sha256.slice(0, 12)}…` : tr.noImage}</span>
          )}
        </div>
        <p className="business-form-hint mb-0 mt-1">{hint}</p>
        {slot.prepared ? <p className="business-form-hint mb-0 mt-1">{preparedNote(slot.prepared, tr)}</p> : null}
        {pendingRemoval ? <p className="business-form-hint business-form-hint--warning mb-0 mt-1">{tr.removedPending}</p> : null}
        {processing === kind ? <p className="business-form-hint mb-0 mt-1" role="status">{tr.processing}</p> : null}
        {slotError[kind] ? (
          <p className="business-form-hint business-form-hint--warning mb-0 mt-1" role="alert">
            {slotError[kind]}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2 mt-2">
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(ev) => {
              const file = ev.target.files?.[0];
              ev.target.value = "";
              void pickFile(kind, file);
            }}
          />
          <button
            type="button"
            className={portalSecondaryCta(isLight)}
            disabled={processing !== null || saving}
            onClick={() => input.current?.click()}
          >
            {slot.sha256 ? tr.change : tr.upload}
          </button>
          {slot.sha256 ? (
            <button type="button" className={portalSecondaryCta(isLight)} disabled={saving} onClick={() => removeImage(kind)}>
              {tr.remove}
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const textField = (key: "footerNote" | "footerPromoText", label: string) => {
    const len = brandingTextLength(form[key]);
    const tooLong = len > BRANDING_TEXT_MAX;
    return (
      <div className="business-form-field business-form-field--wide">
        <label className="business-form-label" htmlFor={`receipt-branding-${key}`}>
          {label}
        </label>
        <textarea
          id={`receipt-branding-${key}`}
          rows={2}
          className={portalInputClass(isLight)}
          value={form[key]}
          aria-invalid={tooLong}
          onChange={(ev) => {
            const value = ev.target.value;
            setSuccess(null);
            setForm((cur) => ({ ...cur, [key]: value }));
          }}
        />
        <p className={`business-form-hint mb-0 mt-1 ${tooLong ? "business-form-hint--warning" : ""}`}>
          {tooLong ? tr.errTextTooLong.replace("{max}", String(BRANDING_TEXT_MAX)) : `${len} / ${BRANDING_TEXT_MAX}`}
        </p>
      </div>
    );
  };

  return (
    <section className={shell} data-testid="receipt-branding">
      <div className="business-form-head">
        <div>
          <h2 className="dashboard-panel-title m-0">{tr.title}</h2>
          <p className="dashboard-text-muted text-xs mt-1 mb-0">{tr.subtitle}</p>
        </div>
      </div>

      {server.configured ? (
        <p className="business-form-hint mb-2" data-testid="receipt-branding-version">
          {tr.versionInfo
            .replace("{version}", String(server.version))
            .replace("{date}", new Date(server.updatedAt).toLocaleString())}
        </p>
      ) : (
        <div className="business-form-alert" role="note" data-testid="receipt-branding-not-configured">
          <strong>{tr.notConfigured}</strong> {tr.initHint}
        </div>
      )}
      <p className="business-form-hint mb-3">{tr.futureOnly}</p>

      {(error || success) && (
        <div className={`business-form-alert ${error ? "business-form-alert--error" : "business-form-alert--success"}`} role="status">
          {error ?? success}
          {conflict ? (
            <button type="button" className={`${portalSecondaryCta(isLight)} ms-3`} onClick={() => void reload()}>
              {tr.reload}
            </button>
          ) : null}
        </div>
      )}

      <form onSubmit={save} className="business-form">
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
          <div>
            <div className="business-form-grid">
              {imageCard("logo", tr.logoTitle, tr.logoHint, logoInput)}
              {imageCard("footerImage", tr.qrTitle, tr.qrHint, footerInput)}
              {textField("footerNote", tr.footerNote)}
              {textField("footerPromoText", tr.footerPromo)}
            </div>
          </div>
          <div>
            <div className={portalSectionLabel(isLight)}>{tr.preview}</div>
            {/* Receipt paper is always white, in light and dark mode. */}
            <div
              className="mx-auto mt-2 rounded-md border border-slate-300 bg-white p-4 text-slate-900 shadow-sm"
              style={{ maxWidth: 300, fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 12 }}
              data-testid="receipt-branding-preview"
            >
              {form.logo.dataUrl ? (
                <img src={form.logo.dataUrl} alt="" className="mx-auto mb-2 max-h-20 max-w-full object-contain" />
              ) : null}
              <div className="text-center font-bold">{companyName || "—"}</div>
              <div className="my-2 border-t border-dashed border-slate-400" />
              <div className="flex justify-between gap-2">
                <span>1 × {tr.previewItem}</span>
                <span dir="ltr">10.000</span>
              </div>
              <div className="mt-1 flex justify-between gap-2 font-bold">
                <span>{tr.previewTotal}</span>
                <span dir="ltr">10.000</span>
              </div>
              <div className="my-2 border-t border-dashed border-slate-400" />
              {form.footerNote.trim() ? <p className="m-0 whitespace-pre-wrap text-center">{form.footerNote.trim()}</p> : null}
              {form.footerPromoText.trim() ? (
                <p className="m-0 mt-1 whitespace-pre-wrap text-center font-semibold">{form.footerPromoText.trim()}</p>
              ) : null}
              {form.footerImage.dataUrl ? (
                <img
                  src={form.footerImage.dataUrl}
                  alt=""
                  className="mx-auto mt-2 max-w-[60%]"
                  style={{ imageRendering: "pixelated" }}
                />
              ) : null}
            </div>
          </div>
        </div>

        <div className="business-form-actions">
          <button
            type="submit"
            disabled={saving || processing !== null || textInvalid || !dirty || conflict}
            className={`${portalPrimaryCta()} disabled:opacity-60`}
            data-testid="receipt-branding-save"
          >
            {saving ? tr.saving : tr.save}
          </button>
        </div>
      </form>
    </section>
  );
}
