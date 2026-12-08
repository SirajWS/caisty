import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import {
  formatDocumentDateTime,
  formatDocumentMoney,
} from "../../lib/documents/formatters";
import {
  compactCorrectionReference,
  formatCorrectionMinorUnits,
  formatStoredTaxRateBps,
} from "../../lib/receipts/correctionDocuments";
import type { PortalCorrectionReceiptDocument } from "../../lib/portalApi";
import { refundActorLabel } from "../../lib/refunds/refundActorLabel";

export function CorrectionReceiptDetailDrawer({
  open,
  correction,
  loading,
  error,
  pdfError,
  pdfBusy,
  pdfExportSupported = true,
  labels,
  locale,
  timezone,
  onClose,
  onRetry,
  onDownloadPdf,
}: {
  open: boolean;
  correction: PortalCorrectionReceiptDocument | null;
  loading: boolean;
  error: boolean;
  pdfError: boolean;
  pdfBusy: boolean;
  pdfExportSupported?: boolean;
  labels: {
    title: string;
    close: string;
    retry: string;
    unavailable: string;
    pdfFailed: string;
    downloadCorrectionPdf: string;
    pdfArabicLimitation: string;
    loading: string;
    partialRefund: string;
    finalRefund: string;
    unknownRefund: string;
    originalReceipt: string;
    canonicalId: string;
    stableReference: string;
    refundConfirmedAt: string;
    compactReference: string;
    correctionItems: string;
    amountOnlyItems: string;
    colProduct: string;
    colQuantity: string;
    refundedGross: string;
    refundedNet: string;
    refundedVat: string;
    /** TAX.LEGACY.1 */
    legacyVatCorrection?: string;
    storedTaxRate: string;
    originalPaymentMethod: string;
    originalGross: string;
    refundReason: string;
    actor: string;
    ownerAuthorization: string;
    refundDevice: string;
    historicalReconstruction: string;
    incompleteInformation: string;
    payoutNotConfirmed: string;
    payoutStatus: string;
    unavailableValue: string;
    dash: string;
  };
  locale: string;
  timezone: string;
  onClose: () => void;
  onRetry: () => void;
  onDownloadPdf: () => void;
}) {
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  useEffect(() => {
    if (open) closeBtnRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const classification =
    correction?.refundClassification === "partial"
      ? labels.partialRefund
      : correction?.refundClassification === "final"
        ? labels.finalRefund
        : labels.unknownRefund;
  const currency = correction?.currency ?? "EUR";
  const money = (value: number | null | undefined) =>
    formatCorrectionMinorUnits(value, currency, locale, labels.unavailableValue);

  return createPortal(
    <div className="receipt-detail-root receipt-detail-root--nested">
      <button
        type="button"
        className="receipt-detail-backdrop"
        aria-label={labels.close}
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="receipt-detail-panel receipt-detail-panel--wide caisty-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="caisty-drawer-hero">
          <div className="caisty-drawer-hero-top">
            <div className="caisty-drawer-hero-identity">
              <p className="caisty-drawer-kicker">{labels.title}</p>
              <h2 id={titleId} className="caisty-drawer-order-id">
                {correction
                  ? compactCorrectionReference(correction.correctionDocumentId)
                  : labels.title}
              </h2>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              className="caisty-drawer-dismiss"
              aria-label={labels.close}
              onClick={onClose}
            >
              ×
            </button>
          </div>
          {correction ? (
            <div className="caisty-drawer-hero-amount tabular-nums">
              {money(correction.refundedGrossAmountCents)}
            </div>
          ) : null}
          <div className="caisty-drawer-hero-badges">
            <span className="caisty-badge caisty-badge--danger">{classification}</span>
          </div>
        </header>

        <div className="caisty-drawer-body">
          {loading ? (
            <p className="caisty-drawer-empty">{labels.loading}</p>
          ) : error || !correction ? (
            <div className="caisty-drawer-alerts">
              <p className="caisty-drawer-notice caisty-drawer-notice--attention">
                {labels.unavailable}
              </p>
              <button
                type="button"
                className="caisty-drawer-footer-secondary"
                onClick={onRetry}
              >
                {labels.retry}
              </button>
            </div>
          ) : (
            <>
              {pdfError ? (
                <div className="caisty-drawer-alerts">
                  <p className="caisty-drawer-notice caisty-drawer-notice--attention">
                    {labels.pdfFailed}
                  </p>
                </div>
              ) : null}
              {pdfExportSupported ? null : (
                <p className="caisty-drawer-notice caisty-drawer-notice--attention">
                  {labels.pdfArabicLimitation}
                </p>
              )}
              {correction.legacyReconstructed ? (
                <p className="caisty-drawer-notice caisty-drawer-notice--attention">
                  {labels.historicalReconstruction}
                </p>
              ) : null}
              {correction.financialCalculationVersion !== 2 ? (
                <p className="caisty-drawer-notice" data-testid="correction-vat-legacy">
                  {labels.legacyVatCorrection ??
                    "The original receipt was recorded with the legacy VAT calculation. VAT amounts are shown as recorded."}
                </p>
              ) : null}
              {correction.incompleteLines || !correction.complete ? (
                <p className="caisty-drawer-notice">{labels.incompleteInformation}</p>
              ) : null}

              <section className="caisty-drawer-section">
                <h3 className="caisty-drawer-section-title">{labels.title}</h3>
                <dl className="caisty-drawer-facts">
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.originalReceipt}</dt>
                    <dd className="caisty-drawer-fact-value">
                      {correction.originalReceiptNumber || labels.dash}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.canonicalId}</dt>
                    <dd className="caisty-drawer-fact-value break-all">
                      {correction.correctionDocumentId}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.stableReference}</dt>
                    <dd className="caisty-drawer-fact-value break-all">
                      {correction.displayReference}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.refundConfirmedAt}</dt>
                    <dd className="caisty-drawer-fact-value">
                      {formatDocumentDateTime(
                        new Date(correction.occurredAt),
                        locale,
                        timezone,
                      )}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.compactReference}</dt>
                    <dd className="caisty-drawer-fact-value">
                      {compactCorrectionReference(correction.correctionDocumentId)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="caisty-drawer-section">
                <h3 className="caisty-drawer-section-title">{labels.correctionItems}</h3>
                {correction.refundedLineAllocations.length === 0 ? (
                  <p className="caisty-drawer-empty">{labels.amountOnlyItems}</p>
                ) : (
                  <div className="caisty-drawer-items-scroll">
                    <table className="caisty-drawer-items-table">
                      <thead>
                        <tr>
                          <th scope="col">{labels.colProduct}</th>
                          <th scope="col">{labels.colQuantity}</th>
                          <th scope="col">{labels.refundedGross}</th>
                          <th scope="col">{labels.refundedNet}</th>
                          <th scope="col">{labels.refundedVat}</th>
                          <th scope="col">{labels.storedTaxRate}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {correction.refundedLineAllocations.map((line, index) => (
                          <tr key={`${line.originalLineId ?? "line"}-${index}`}>
                            <td>{line.storedProductName || labels.unavailableValue}</td>
                            <td>
                              {line.refundedQuantity == null
                                ? labels.unavailableValue
                                : line.refundedQuantity}
                            </td>
                            <td className="tabular-nums">
                              {money(line.refundedGrossAmountCents)}
                            </td>
                            <td className="tabular-nums">
                              {money(line.refundedNetAmountCents)}
                            </td>
                            <td className="tabular-nums">
                              {money(line.refundedVatAmountCents)}
                            </td>
                            <td>
                              {formatStoredTaxRateBps(
                                line.storedTaxRateBps,
                                labels.unavailableValue,
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="caisty-drawer-section">
                <dl className="caisty-drawer-totals">
                  <div className="caisty-drawer-total-row">
                    <dt>{labels.refundedNet}</dt>
                    <dd className="tabular-nums">{money(correction.refundedNetAmountCents)}</dd>
                  </div>
                  <div className="caisty-drawer-total-row">
                    <dt>{labels.refundedVat}</dt>
                    <dd className="tabular-nums">{money(correction.refundedVatAmountCents)}</dd>
                  </div>
                  <div className="caisty-drawer-total-row caisty-drawer-total-row--gross">
                    <dt>{labels.refundedGross}</dt>
                    <dd className="tabular-nums">
                      {money(correction.refundedGrossAmountCents)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="caisty-drawer-section">
                <dl className="caisty-drawer-facts">
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.originalPaymentMethod}</dt>
                    <dd className="caisty-drawer-fact-value">
                      {correction.originalPaymentMethod || labels.unavailableValue}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.originalGross}</dt>
                    <dd className="caisty-drawer-fact-value tabular-nums">
                      {formatDocumentMoney(
                        correction.originalGrossAmountCents,
                        currency,
                        locale,
                      )}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.refundReason}</dt>
                    <dd className="caisty-drawer-fact-value">
                      {correction.refundReasonLabel ||
                        correction.refundReasonCode ||
                        labels.dash}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.actor}</dt>
                    <dd className="caisty-drawer-fact-value" title={correction.actorId || undefined}>
                      {refundActorLabel(
                        { employeeName: correction.employeeName, actor: correction.actorId },
                        labels.ownerAuthorization,
                      ) || labels.unavailableValue}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.refundDevice}</dt>
                    <dd className="caisty-drawer-fact-value break-all">
                      {correction.refundStationCode ||
                        correction.refundDeviceId ||
                        labels.unavailableValue}
                    </dd>
                  </div>
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">{labels.payoutStatus}</dt>
                    <dd className="caisty-drawer-fact-value">
                      {correction.providerPayoutStatus ===
                      "recorded_not_provider_confirmed"
                        ? labels.payoutNotConfirmed
                        : correction.providerPayoutStatus || labels.unavailableValue}
                    </dd>
                  </div>
                </dl>
              </section>
            </>
          )}
        </div>

        <footer className="caisty-drawer-footer">
          <div className="caisty-drawer-footer-actions">
            {pdfExportSupported ? (
              <button
                type="button"
                className="caisty-drawer-footer-secondary"
                disabled={!correction || pdfBusy}
                onClick={onDownloadPdf}
              >
                {labels.downloadCorrectionPdf}
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="caisty-drawer-footer-primary"
            onClick={onClose}
          >
            {labels.close}
          </button>
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
