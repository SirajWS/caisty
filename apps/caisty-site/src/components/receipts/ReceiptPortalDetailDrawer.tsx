import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatDocumentDateTime } from "../../lib/documents/formatters";
import { formatMinorUnits } from "../../lib/money/formatMinorUnits";
import type { DocumentIdentity } from "../../lib/documents/types";
import { fetchPortalReceiptAsset, type PortalReceiptDetailResponse } from "../../lib/portalApi";
import {
  historicalReceiptIdentity,
  loadRecordedReceiptLogo,
  receiptIssuerView,
  type ReceiptIssuerLabels,
} from "../../lib/receipts/receiptIssuer";
import { useLanguage } from "../../lib/LanguageContext";
import { getPortalTranslations } from "../../lib/translations";
import {
  presentFiscalStatus,
  type FiscalConfigInput,
  type FiscalStatusLabels,
  type FiscalTone,
} from "../../lib/fiscal/fiscalStatusPresentation";
import { OrderPaymentBadge } from "../orders/OrderPaymentBadge";
import { OrderTimeline, type CaistyActivityEvent } from "../orders/OrderTimeline";
import type { ReceiptEventRow } from "../../lib/receipts/types";
import {
  receiptDiscount,
  isLegacyVatReceipt,
  receiptVatBreakdown,
  vatRateLabel,
} from "../../lib/receipts/receiptPresentation";

// FISCAL.STATUS.1: badge colour follows the presented state, not the raw stored value.
function fiscalBadgeClass(tone: FiscalTone): string {
  if (tone === "attention") return "caisty-badge caisty-badge--warning";
  if (tone === "success") return "caisty-badge caisty-badge--success";
  if (tone === "danger") return "caisty-badge caisty-badge--danger";
  return "caisty-badge caisty-badge--neutral";
}

function DrawerFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="caisty-drawer-fact">
      <dt className="caisty-drawer-fact-label">{label}</dt>
      <dd className="caisty-drawer-fact-value">{children}</dd>
    </div>
  );
}

function DrawerSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="caisty-drawer-section">
      <h3 className="caisty-drawer-section-title">{title}</h3>
      {children}
    </section>
  );
}

export function ReceiptPortalDetailDrawer({
  open,
  detail,
  detailLoading,
  events,
  printStats,
  refundSummary,
  labels,
  locale,
  timezone,
  fiscalConfig,
  fiscalStatusLabels,
  onClose,
  onPrint,
  correctionsSlot,
}: {
  open: boolean;
  detail: PortalReceiptDetailResponse | null;
  detailLoading: boolean;
  events: ReceiptEventRow[];
  printStats: {
    originalPrint: string;
    reprintCount: string;
    lastPrintTime: string;
    reprintActor: string;
  };
  /** Account identity; no longer shown for a historical receipt (RECEIPT.PRESENTATION.CLOUD.1). */
  identity: DocumentIdentity | null;
  refundSummary?: {
    originalAmountCents: number;
    refundedAmountCents: number;
    remainingAmountCents?: number;
    refundableAmountCents: number;
    currency: string;
  } | null;
  labels: {
    title: string;
    business: string;
    store: string;
    receipt: string;
    date: string;
    time: string;
    customer: string;
    payment: string;
    fiscal: string;
    amount: string;
    device: string;
    status: string;
    fiscalPending: string;
    itemsTitle: string;
    itemsEmpty: string;
    colProduct: string;
    colQuantity: string;
    colUnitPrice: string;
    colLineTotal: string;
    totalsTitle: string;
    netTotal: string;
    taxTotal: string;
    grossTotal: string;
    printStatsTitle: string;
    originalPrint: string;
    reprintCount: string;
    lastPrintTime: string;
    reprintActor: string;
    stationCode: string;
    cashier: string;
    cashierNotRecorded: string;
    /** RECEIPT.CONSISTENCY.1a */
    discounts?: string;
    vatBreakdownTitle?: string;
    vatBreakdownUnavailable?: string;
    /** TAX.LEGACY.1 */
    vatAsRecorded?: string;
    vatLegacyNotice?: string;
    historyTitle: string;
    historyEmpty: string;
    sectionOverview: string;
    sectionPos: string;
    sectionPayment: string;
    sectionFiscal: string;
    sectionActivity: string;
    sectionProducts: string;
    sectionTotals: string;
    printReceipt: string;
    paymentPending: string;
    paymentPaid: string;
    close: string;
    dash: string;
    statusActive: string;
    statusRefunded: string;
    statusPartialRefund: string;
    statusVoided: string;
    refundedAmount: string;
    remainingAmount: string;
    currentPaymentMethod: string;
    /** RECEIPT.PRESENTATION.CLOUD.1 */
    issuerTitle?: string;
    issuerNotRecorded?: string;
  } & Partial<ReceiptIssuerLabels>;
  locale: string;
  timezone: string;
  isLight: boolean;
  /** Organization fiscal configuration; absent = no fiscal integration configured. */
  fiscalConfig?: FiscalConfigInput | null;
  /** Defaults to the portal `fiscalStatus` translations of the active language. */
  fiscalStatusLabels?: FiscalStatusLabels;
  onClose: () => void;
  onPrint?: () => void;
  correctionsSlot?: ReactNode;
}) {
  const { language } = useLanguage();
  const titleId = useId();
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const receipt = detail?.receipt ?? null;

  // RECEIPT.PRESENTATION.CLOUD.1 — issuer as frozen at checkout; never today's profile.
  const issuer = receiptIssuerView(receipt?.presentation ?? null, {
    issuerName: labels.issuerName ?? "Company",
    issuerLegalName: labels.issuerLegalName ?? "Legal name",
    issuerAddress: labels.issuerAddress ?? "Address",
    issuerVatId: labels.issuerVatId ?? "VAT ID",
    issuerTaxNumber: labels.issuerTaxNumber ?? "Tax number",
    issuerPhone: labels.issuerPhone ?? "Phone",
    issuerStation: labels.issuerStation ?? "Station",
    issuerQueue: labels.issuerQueue ?? "Queue number",
    issuerFooter: labels.issuerFooter ?? "Receipt footer",
  });
  // Business / store / station of THIS receipt: recorded values or "not recorded",
  // never the Portal account's current identity.
  const recordedIdentity = historicalReceiptIdentity(
    receipt?.presentation ?? null,
    labels.issuerNotRecorded ?? labels.dash,
  );
  const [issuerLogo, setIssuerLogo] = useState("");
  useEffect(() => {
    let alive = true;
    setIssuerLogo("");
    if (open && issuer.logoSha256) {
      void loadRecordedReceiptLogo(issuer.logoSha256, fetchPortalReceiptAsset).then((url) => {
        if (alive) setIssuerLogo(url);
      });
    }
    return () => {
      alive = false;
    };
  }, [open, issuer.logoSha256]);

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
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) closeBtnRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const receiptNumber =
    receipt?.receiptNumber?.trim() ||
    receipt?.localReceiptId ||
    labels.dash;

  const issuedAtLabel = receipt?.issuedAt
    ? formatDocumentDateTime(new Date(receipt.issuedAt), locale, timezone)
    : labels.dash;

  const statusLabel =
    receipt?.status === "active"
      ? labels.statusActive
      : receipt?.status === "refunded"
        ? labels.statusRefunded
        : receipt?.status === "partial_refund"
          ? labels.statusPartialRefund
          : receipt?.status === "voided"
            ? labels.statusVoided
            : labels.dash;

  const currency = receipt?.currency ?? "EUR";
  const formatMoney = (minor: number) =>
    formatMinorUnits(minor, currency, locale);

  const fiscal = receipt
    ? presentFiscalStatus({
        config: fiscalConfig,
        storedStatus: receipt.fiscalStatus,
        labels: fiscalStatusLabels ?? getPortalTranslations(language).fiscalStatus,
      })
    : null;

  const paymentMethod = receipt?.paymentMethod?.trim() || labels.dash;
  const paymentStatus =
    receipt?.status === "voided" || receipt?.status === "refunded"
      ? "cancelled"
      : "paid";

  const translatedById = new Map(events.map((event) => [event.id, event]));
  const activityEvents: CaistyActivityEvent[] = (detail?.timeline ?? []).map(
    (event) => ({
      id: event.id,
      kind: event.kind,
      label: translatedById.get(event.id)?.label || event.label,
      occurredAt: event.occurredAt,
      actor: translatedById.get(event.id)?.actor || event.actor,
      summary: event.summary,
      source: "receipt" as const,
    }),
  );

  return createPortal(
    <div className="receipt-detail-root">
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
                {receiptNumber}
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

          <div className="caisty-drawer-hero-amount tabular-nums">
            {receipt ? formatMoney(receipt.grossCents) : labels.dash}
          </div>

          <div className="caisty-drawer-hero-badges">
            <span
              className={
                receipt?.status === "active"
                  ? "caisty-badge caisty-badge--success"
                  : receipt?.status === "refunded" ||
                      receipt?.status === "partial_refund"
                    ? "caisty-badge caisty-badge--danger"
                    : "caisty-badge caisty-badge--neutral"
              }
            >
              {statusLabel}
            </span>
            <OrderPaymentBadge
              status={paymentStatus}
              methodLabel={paymentMethod}
              pendingLabel={labels.paymentPending}
              paidLabel={labels.paymentPaid}
            />
            {fiscal ? (
              <span className={fiscalBadgeClass(fiscal.tone)}>{fiscal.label}</span>
            ) : null}
          </div>

          <p className="caisty-drawer-hero-meta">
            <span>{issuedAtLabel}</span>
          </p>
        </header>

        <div className="caisty-drawer-body">
          {detailLoading || !receipt ? (
            <div
              className="caisty-drawer-skeleton-stack caisty-drawer-skeleton-stack--body"
              aria-hidden="true"
            >
              <div className="caisty-drawer-skeleton-block" />
              <div className="caisty-drawer-skeleton-line" />
              <div className="caisty-drawer-skeleton-line caisty-drawer-skeleton-line--short" />
            </div>
          ) : (
            <>
              {fiscal?.note ? (
                <div className="caisty-drawer-alerts">
                  <p className="caisty-drawer-notice caisty-drawer-notice--attention">
                    {fiscal.note}
                  </p>
                </div>
              ) : null}

              {refundSummary && refundSummary.refundedAmountCents > 0 ? (
                <div className="caisty-drawer-alerts">
                  <p className="caisty-drawer-notice caisty-drawer-notice--danger">
                    {labels.refundedAmount}:{" "}
                    {formatMoney(refundSummary.refundedAmountCents)}
                  </p>
                </div>
              ) : null}

              {correctionsSlot}

              <DrawerSection title={labels.sectionOverview}>
                <dl className="caisty-drawer-facts">
                  <DrawerFact label={labels.receipt}>{receiptNumber}</DrawerFact>
                  <DrawerFact label={labels.status}>{statusLabel}</DrawerFact>
                  <DrawerFact label={labels.payment}>{paymentMethod}</DrawerFact>
                  <DrawerFact label={labels.grossTotal}>
                    <span className="tabular-nums">
                      {formatMoney(receipt.grossCents)}
                    </span>
                  </DrawerFact>
                  {refundSummary ? (
                    <>
                      <DrawerFact label={labels.refundedAmount}>
                        <span className="tabular-nums">
                          {formatMoney(refundSummary.refundedAmountCents)}
                        </span>
                      </DrawerFact>
                      <DrawerFact label={labels.remainingAmount}>
                        <span className="tabular-nums">
                          {formatMoney(
                            refundSummary.remainingAmountCents ??
                              refundSummary.originalAmountCents -
                                refundSummary.refundedAmountCents,
                          )}
                        </span>
                      </DrawerFact>
                    </>
                  ) : null}
                  <DrawerFact label={labels.date}>{issuedAtLabel}</DrawerFact>
                  <DrawerFact label={labels.cashier}>
                    {receipt.cashier?.trim() || labels.cashierNotRecorded}
                  </DrawerFact>
                </dl>
              </DrawerSection>

              <DrawerSection title={labels.issuerTitle ?? "Issuer (as recorded at sale)"}>
                {issuer.recorded ? (
                  <>
                    {issuerLogo ? (
                      <img
                        src={issuerLogo}
                        alt=""
                        data-testid="receipt-issuer-logo"
                        style={{ maxWidth: 120, maxHeight: 60, objectFit: "contain", marginBottom: 8 }}
                      />
                    ) : null}
                    <dl className="caisty-drawer-facts" data-testid="receipt-issuer">
                      {issuer.rows.map(([label, value]) => (
                        <DrawerFact key={label} label={label}>
                          {value}
                        </DrawerFact>
                      ))}
                    </dl>
                  </>
                ) : (
                  <p className="caisty-drawer-empty" data-testid="receipt-issuer-not-recorded">
                    {labels.issuerNotRecorded ?? "Company details not recorded for this receipt"}
                  </p>
                )}
              </DrawerSection>

              <DrawerSection title={labels.sectionPos}>
                <dl className="caisty-drawer-facts">
                  <DrawerFact label={labels.business}>
                    <span data-testid="receipt-recorded-business">{recordedIdentity.businessName}</span>
                  </DrawerFact>
                  <DrawerFact label={labels.store}>{recordedIdentity.storeName}</DrawerFact>
                  <DrawerFact label={labels.device}>
                    {recordedIdentity.stationName || receipt.deviceName || labels.dash}
                  </DrawerFact>
                  <DrawerFact label={labels.stationCode}>
                    {receipt.stationCode?.trim() || labels.dash}
                  </DrawerFact>
                  {receipt.localOrderId ? (
                    <DrawerFact label={labels.receipt}>
                      {receipt.localOrderId}
                    </DrawerFact>
                  ) : null}
                </dl>
              </DrawerSection>

              <DrawerSection title={labels.sectionProducts}>
                {receipt.items.length > 0 ? (
                  <div className="caisty-drawer-items-scroll">
                    <table className="caisty-drawer-items-table">
                      <thead>
                        <tr>
                          <th scope="col">{labels.colProduct}</th>
                          <th scope="col">{labels.colQuantity}</th>
                          <th scope="col">{labels.colUnitPrice}</th>
                          <th scope="col">{labels.colLineTotal}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {receipt.items.map((line, index) => (
                          <tr key={`${line.sku ?? "line"}-${index}`}>
                            <td>
                              {line.productName || line.sku || labels.dash}
                            </td>
                            <td>{line.quantity}</td>
                            <td className="tabular-nums">
                              {formatMoney(line.unitPriceCents)}
                            </td>
                            <td className="tabular-nums">
                              {formatMoney(line.lineTotalCents)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="caisty-drawer-empty">{labels.itemsEmpty}</p>
                )}
              </DrawerSection>

              <DrawerSection title={labels.sectionTotals}>
                <dl className="caisty-drawer-totals">
                  {(() => {
                    // RECEIPT.CONSISTENCY.1a — recorded or provably zero, else "—".
                    const discount = receiptDiscount(receipt);
                    return (
                      <div className="caisty-drawer-total-row" data-testid="receipt-discount">
                        <dt>{labels.discounts ?? "Discounts"}</dt>
                        <dd className="tabular-nums">
                          {discount.known ? formatMoney(-discount.cents) : labels.dash}
                        </dd>
                      </div>
                    );
                  })()}
                  <div className="caisty-drawer-total-row">
                    <dt>{labels.netTotal}</dt>
                    <dd className="tabular-nums">
                      {formatMoney(receipt.netCents)}
                    </dd>
                  </div>
                  <div className="caisty-drawer-total-row">
                    <dt>
                      {isLegacyVatReceipt(receipt)
                        ? (labels.vatAsRecorded ?? "VAT (as recorded)")
                        : labels.taxTotal}
                    </dt>
                    <dd className="tabular-nums">
                      {formatMoney(receipt.taxCents)}
                    </dd>
                  </div>
                  <div className="caisty-drawer-total-row caisty-drawer-total-row--gross">
                    <dt>{labels.grossTotal}</dt>
                    <dd className="tabular-nums">
                      {formatMoney(receipt.grossCents)}
                    </dd>
                  </div>
                </dl>
              </DrawerSection>

              <DrawerSection title={labels.vatBreakdownTitle ?? "VAT breakdown"}>
                {(() => {
                  const vat = receiptVatBreakdown(receipt);
                  if (!vat.available && vat.legacy) {
                    return (
                      <p className="caisty-drawer-empty" data-testid="receipt-vat-legacy">
                        {labels.vatLegacyNotice ??
                          "Recorded with the legacy VAT calculation — breakdown by rate not available."}
                      </p>
                    );
                  }
                  if (!vat.available) {
                    return (
                      <p className="caisty-drawer-empty" data-testid="receipt-vat-unavailable">
                        {labels.vatBreakdownUnavailable ?? "VAT breakdown by rate not available"}
                      </p>
                    );
                  }
                  return (
                    <dl className="caisty-drawer-totals" data-testid="receipt-vat-breakdown">
                      {vat.rows.map((row) => (
                        <div key={row.rateBps} className="caisty-drawer-total-row">
                          <dt>
                            {labels.taxTotal} {vatRateLabel(row.rateBps)} ({formatMoney(row.netCents)})
                          </dt>
                          <dd className="tabular-nums">{formatMoney(row.taxCents)}</dd>
                        </div>
                      ))}
                    </dl>
                  );
                })()}
              </DrawerSection>

              <DrawerSection title={labels.sectionPayment}>
                <dl className="caisty-drawer-facts">
                  <DrawerFact label={labels.currentPaymentMethod}>
                    {paymentMethod}
                  </DrawerFact>
                  <DrawerFact label={labels.amount}>
                    <span className="tabular-nums">
                      {formatMoney(receipt.grossCents)}
                    </span>
                  </DrawerFact>
                  <DrawerFact label={labels.status}>{statusLabel}</DrawerFact>
                </dl>
              </DrawerSection>

              <DrawerSection title={labels.sectionFiscal}>
                <dl className="caisty-drawer-facts">
                  <DrawerFact label={labels.fiscal}>
                    <span className={fiscalBadgeClass(fiscal?.tone ?? "neutral")}>
                      {fiscal?.label ?? labels.dash}
                    </span>
                  </DrawerFact>
                </dl>
              </DrawerSection>

              <DrawerSection title={labels.printStatsTitle}>
                <dl className="caisty-drawer-facts">
                  <DrawerFact label={labels.originalPrint}>
                    {printStats.originalPrint}
                  </DrawerFact>
                  <DrawerFact label={labels.reprintCount}>
                    {printStats.reprintCount}
                  </DrawerFact>
                  <DrawerFact label={labels.lastPrintTime}>
                    {printStats.lastPrintTime}
                  </DrawerFact>
                  <DrawerFact label={labels.reprintActor}>
                    {printStats.reprintActor}
                  </DrawerFact>
                </dl>
              </DrawerSection>

              <OrderTimeline
                events={activityEvents}
                locale={locale}
                timezone={timezone}
                title={labels.sectionActivity}
                emptyLabel={labels.historyEmpty}
                loading={detailLoading}
                sourceLabels={{
                  order: labels.receipt,
                  receipt: labels.receipt,
                }}
              />
            </>
          )}
        </div>

        <footer className="caisty-drawer-footer">
          <div className="caisty-drawer-footer-actions">
            {onPrint ? (
              <button
                type="button"
                className="caisty-drawer-footer-secondary"
                onClick={onPrint}
                disabled={!receipt || detailLoading}
              >
                {labels.printReceipt}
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
