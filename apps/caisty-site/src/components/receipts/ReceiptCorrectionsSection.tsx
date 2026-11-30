import {
  compactCorrectionReference,
  formatCorrectionMinorUnits,
} from "../../lib/receipts/correctionDocuments";
import { formatDocumentDateTime } from "../../lib/documents/formatters";
import type { PortalCorrectionDocumentSummary } from "../../lib/portalApi";

export function ReceiptCorrectionsSection({
  loading,
  error,
  totalCount,
  corrections,
  labels,
  locale,
  timezone,
  onRetry,
  onView,
  onDownloadPdf,
  pdfBusyId,
  pdfExportSupported = true,
}: {
  loading: boolean;
  error: boolean;
  totalCount: number;
  corrections: PortalCorrectionDocumentSummary[];
  labels: {
    title: string;
    count: string;
    empty: string;
    loading: string;
    retry: string;
    unavailable: string;
    partialRefund: string;
    finalRefund: string;
    unknownRefund: string;
    refundedGross: string;
    refundedNet: string;
    refundedVat: string;
    viewCorrection: string;
    downloadCorrectionPdf: string;
    pdfArabicLimitation: string;
    dash: string;
  };
  locale: string;
  timezone: string;
  onRetry: () => void;
  onView: (eventId: string) => void;
  onDownloadPdf: (eventId: string) => void;
  pdfBusyId: string | null;
  pdfExportSupported?: boolean;
}) {
  const countLabel = labels.count.replace("{{count}}", String(totalCount));

  return (
    <section className="caisty-drawer-section">
      <h3 className="caisty-drawer-section-title">{labels.title}</h3>
      <p className="caisty-drawer-hero-meta">{countLabel}</p>
      {pdfExportSupported ? null : (
        <p className="caisty-drawer-notice caisty-drawer-notice--attention">
          {labels.pdfArabicLimitation}
        </p>
      )}

      {loading ? (
        <p className="caisty-drawer-empty">{labels.loading}</p>
      ) : error ? (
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
      ) : corrections.length === 0 ? (
        <p className="caisty-drawer-empty">{labels.empty}</p>
      ) : (
        <ul className="caisty-correction-list">
          {corrections.map((row) => {
            const classification =
              row.refundClassification === "partial"
                ? labels.partialRefund
                : row.refundClassification === "final"
                  ? labels.finalRefund
                  : labels.unknownRefund;
            return (
              <li
                key={row.correctionDocumentId}
                className="caisty-correction-card"
              >
                <div className="caisty-correction-card-top">
                  <span className="caisty-badge caisty-badge--danger">
                    {classification}
                  </span>
                  <span className="caisty-drawer-kicker">
                    {compactCorrectionReference(row.correctionDocumentId)}
                  </span>
                </div>
                <p className="caisty-drawer-hero-meta">
                  {formatDocumentDateTime(
                    new Date(row.occurredAt),
                    locale,
                    timezone,
                  )}
                </p>
                <p>{row.refundReasonLabel || row.refundReasonCode || labels.dash}</p>
                <dl className="caisty-drawer-facts">
                  <div className="caisty-drawer-fact">
                    <dt className="caisty-drawer-fact-label">
                      {labels.refundedGross}
                    </dt>
                    <dd className="caisty-drawer-fact-value tabular-nums">
                      {formatCorrectionMinorUnits(
                        row.refundedGrossAmountCents,
                        row.currency,
                        locale,
                        labels.dash,
                      )}
                    </dd>
                  </div>
                  {row.refundedNetAmountCents != null ? (
                    <div className="caisty-drawer-fact">
                      <dt className="caisty-drawer-fact-label">
                        {labels.refundedNet}
                      </dt>
                      <dd className="caisty-drawer-fact-value tabular-nums">
                        {formatCorrectionMinorUnits(
                          row.refundedNetAmountCents,
                          row.currency,
                          locale,
                          labels.dash,
                        )}
                      </dd>
                    </div>
                  ) : null}
                  {row.refundedVatAmountCents != null ? (
                    <div className="caisty-drawer-fact">
                      <dt className="caisty-drawer-fact-label">
                        {labels.refundedVat}
                      </dt>
                      <dd className="caisty-drawer-fact-value tabular-nums">
                        {formatCorrectionMinorUnits(
                          row.refundedVatAmountCents,
                          row.currency,
                          locale,
                          labels.dash,
                        )}
                      </dd>
                    </div>
                  ) : null}
                </dl>
                <div className="caisty-drawer-footer-actions">
                  <button
                    type="button"
                    className="caisty-drawer-footer-secondary"
                    onClick={() => onView(row.correctionDocumentId)}
                  >
                    {labels.viewCorrection}
                  </button>
                  {pdfExportSupported ? (
                    <button
                      type="button"
                      className="caisty-drawer-footer-secondary"
                      disabled={pdfBusyId === row.correctionDocumentId}
                      onClick={() => onDownloadPdf(row.correctionDocumentId)}
                    >
                      {labels.downloadCorrectionPdf}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
