import React from "react";
import { usePortalOutlet } from "./PortalLayout";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { getPortalTranslations } from "../lib/translations";
import { getPosReleaseConfig } from "../config/posConfig";
import { portalLocaleTag } from "../lib/portalLocale";
import { deriveReceiptsState } from "../lib/receipts/deriveReceiptsState";
import { usePortalReceiptsData } from "../lib/receipts/usePortalReceiptsData";
import { fetchAllPortalReceiptsForExport } from "../lib/receipts/fetchAllPortalReceiptsForExport";
import {
  DEFAULT_APPLIED_RECEIPTS_PERIOD,
  isIncompatibleCustomReceiptsResponse,
  mapReceiptsPeriodToApi,
} from "../lib/receipts/receiptsPeriod";
import {
  appliedPeriodLabel,
  applyCustomDraft,
  customPickerDraft,
  type ReportsPresetId,
} from "../lib/reports/reportsPeriod";
import { ReceiptsSummary } from "../components/receipts/ReceiptsSummary";
import { ReceiptsFilters } from "../components/receipts/ReceiptsFilters";
import { ReceiptsTable } from "../components/receipts/ReceiptsTable";
import { ReceiptsEmptyState } from "../components/receipts/ReceiptsEmptyState";
import { DashboardFinanceOverview } from "../components/dashboard/DashboardFinanceOverview";
import { PosPaymentOverview } from "../components/dashboard/PosPaymentOverview";
import { readPortalPosFinancial } from "../lib/portal/posFinancial";
import { formatCurrencyExclusionBanner } from "../lib/portal/financialCurrencyScope";
import { ReceiptPortalDetailDrawer } from "../components/receipts/ReceiptPortalDetailDrawer";
import { useOrgFiscalConfig } from "../lib/fiscal/useOrgFiscalConfig";
import { ReceiptCorrectionsSection } from "../components/receipts/ReceiptCorrectionsSection";
import { CorrectionReceiptDetailDrawer } from "../components/receipts/CorrectionReceiptDetailDrawer";
import { usePortalReceiptCorrections } from "../lib/receipts/usePortalReceiptCorrections";
import { isPortalCorrectionPdfLocaleSupported } from "../lib/receipts/correctionDocuments";
import { PortalPagination } from "../components/portal/PortalPagination";
import { OrdersErrorState } from "../components/orders/OrdersErrorState";
import { PortalExportPdfButton } from "../components/portal/PortalExportPdfButton";
import { resolveDocumentIdentity } from "../lib/documents/documentMeta";
import { buildDocumentMeta } from "../lib/documents/documentMeta";
import type { DocumentIdentity } from "../lib/documents/types";
import type { ReceiptTableRow } from "../lib/receipts/types";
import {
  portalPageShell,
  portalPageSubtitle,
  portalPageTitle,
  portalSecondaryCta,
} from "../lib/portalUi";

const PortalReceiptsPage: React.FC = () => {
  // FISCAL.WORDING.1 — authoritative organization fiscal configuration for the receipt panel.
  const fiscalConfig = useOrgFiscalConfig();
  const { customer } = usePortalOutlet();
  const { theme } = useTheme();
  const { language } = useLanguage();
  const t = getPortalTranslations(language);
  const r = t.receipts;
  const isLight = theme === "light";

  const release = React.useMemo(() => getPosReleaseConfig(), []);
  const locale = portalLocaleTag(language);
  const data = usePortalReceiptsData(customer);
  const [exportingPdf, setExportingPdf] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [draftFrom, setDraftFrom] = React.useState("");
  const [draftTo, setDraftTo] = React.useState("");
  const [draftError, setDraftError] = React.useState<string | null>(null);

  const receipts = React.useMemo(
    () => deriveReceiptsState({ data, t, locale }),
    [data, t, locale],
  );

  const showIncompatibleHero = !data.loading && data.incompatibleApi;
  const showErrorHero =
    !data.loading && data.error && !data.incompatibleApi;
  const showEmptyHero =
    !data.loading && !data.error && !receipts.hasReceipts;
  const currencyBanner = readPortalPosFinancial(
    data.page?.summary.posFinancial ?? data.page?.posFinancial,
  )
    ? formatCurrencyExclusionBanner({
        summary: data.page?.summary,
        warning: r.mixedCurrencyWarning,
        inconsistencyWarning: r.currencyInconsistencyWarning,
        detailed: {
          foreign: t.dashboard.live.currencyForeign,
          missing: t.dashboard.live.currencyMissing,
          unsupported: t.dashboard.live.currencyUnsupported,
          invalid: t.dashboard.live.currencyInvalid,
          inconsistent: t.dashboard.live.currencyInconsistent,
        },
      })
    : null;
  const [identity, setIdentity] = React.useState<DocumentIdentity | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void resolveDocumentIdentity(customer).then((value) => {
      if (!cancelled) setIdentity(value);
    });
    return () => {
      cancelled = true;
    };
  }, [customer]);

  React.useEffect(() => {
    const intervalId = window.setInterval(() => {
      data.reload();
    }, 30_000);
    return () => window.clearInterval(intervalId);
  }, [data.reload]);

  const periodLabel = appliedPeriodLabel(data.query.period, t.reports, locale);

  const handleRefresh = React.useCallback(() => {
    if (data.refreshing || exportingPdf) return;
    data.reload();
  }, [data, exportingPdf]);

  const handleViewReceipt = React.useCallback(
    (row: ReceiptTableRow) => {
      void data.openDetail(row.id);
    },
    [data],
  );

  const corrections = usePortalReceiptCorrections(data.detailReceiptId);
  const [pdfBusyId, setPdfBusyId] = React.useState<string | null>(null);
  const [pdfError, setPdfError] = React.useState(false);

  const handlePrintReceipt = React.useCallback(
    async (receiptId: string) => {
      try {
        const resolvedIdentity =
          identity ?? (await resolveDocumentIdentity(customer));
        const { fetchPortalReceiptAsset, fetchPortalReceiptDetail } = await import("../lib/portalApi");
        const { loadRecordedReceiptLogo, prepareLogoForPdf } = await import("../lib/receipts/receiptIssuer");
        const { exportReceiptDetailPdf } = await import(
          "../lib/documents/receiptDocument"
        );
        const { buildReceiptDetailDocumentLabels } = await import(
          "../lib/documents/documentLabels"
        );
        const detail = await fetchPortalReceiptDetail(receiptId);
        const verifiedLogo = await loadRecordedReceiptLogo(
          detail.receipt.presentation?.branding?.logoSha256 ?? null,
          fetchPortalReceiptAsset,
        );
        const issuerLogo = verifiedLogo ? await prepareLogoForPdf(verifiedLogo) : null;
        exportReceiptDetailPdf({
          issuerLogo,
          meta: buildDocumentMeta({
            identity: resolvedIdentity,
            period: { label: periodLabel },
            generatedAt: new Date(),
            timezone: data.page?.timezone ?? "Europe/Berlin",
            currency:
              detail.receipt.currency ||
              data.page?.summary.paymentSummary.currency ||
              "EUR",
            locale,
          }),
          labels: buildReceiptDetailDocumentLabels(t),
          detail,
        });
      } catch {
        // Silent fail — user can retry
      }
    },
    [customer, data.page, identity, locale, periodLabel, t],
  );

  const pdfExportSupported = isPortalCorrectionPdfLocaleSupported(language);

  const handleCorrectionPdf = React.useCallback(
    async (eventId: string) => {
      if (!pdfExportSupported) return;
      if (!data.detailReceiptId) return;
      setPdfBusyId(eventId);
      setPdfError(false);
      try {
        const resolvedIdentity =
          identity ?? (await resolveDocumentIdentity(customer));
        const { loadCorrectionDocument } = await import(
          "../lib/receipts/correctionDocuments"
        );
        const { exportCorrectionReceiptPdf } = await import(
          "../lib/documents/correctionReceiptDocument"
        );
        const { buildCorrectionReceiptDocumentLabels } = await import(
          "../lib/documents/documentLabels"
        );
        const document = await loadCorrectionDocument(
          data.detailReceiptId,
          eventId,
        );
        exportCorrectionReceiptPdf({
          meta: buildDocumentMeta({
            identity: resolvedIdentity,
            period: { label: periodLabel },
            generatedAt: new Date(),
            timezone: data.page?.timezone ?? "Europe/Berlin",
            currency: document.currency || "EUR",
            locale,
          }),
          labels: buildCorrectionReceiptDocumentLabels(t),
          document,
        });
      } catch {
        setPdfError(true);
      } finally {
        setPdfBusyId(null);
      }
    },
    [
      customer,
      data.detailReceiptId,
      data.page,
      identity,
      locale,
      pdfExportSupported,
      periodLabel,
      t,
    ],
  );

  const handlePrintRow = React.useCallback(
    (row: ReceiptTableRow) => {
      void handlePrintReceipt(row.id);
    },
    [handlePrintReceipt],
  );

  const handleExportPdf = React.useCallback(async () => {
    if (data.loading || data.error || data.incompatibleApi) return;
    setExportingPdf(true);
    try {
      const resolvedIdentity =
        identity ?? (await resolveDocumentIdentity(customer));
      const apiPeriod = mapReceiptsPeriodToApi(data.query.period);
      const page = await fetchAllPortalReceiptsForExport({
        ...apiPeriod,
        paymentMethod:
          data.query.paymentMethod === "all"
            ? undefined
            : data.query.paymentMethod,
        status: data.query.status === "all" ? undefined : data.query.status,
        search: data.query.search.trim() || undefined,
        sort: data.query.sort,
      });
      const { exportReceiptsListPdf } = await import(
        "../lib/documents/receiptsListDocument"
      );
      const { buildReceiptsListDocumentLabels } = await import(
        "../lib/documents/documentLabels"
      );
      if (isIncompatibleCustomReceiptsResponse(data.query.period, page)) {
        return;
      }
      {
        const labels = buildReceiptsListDocumentLabels(t);
        const periodFrom =
          page.from ||
          page.posFinancial?.period?.fromInclusive ||
          page.summary.posFinancial?.period?.fromInclusive ||
          "";
        const periodTo =
          page.to ||
          page.posFinancial?.period?.toInclusive ||
          page.summary.posFinancial?.period?.toInclusive ||
          "";
        exportReceiptsListPdf({
          meta: {
            ...buildDocumentMeta({
              identity: resolvedIdentity,
              period: { label: periodLabel },
              generatedAt: new Date(),
              timezone: page.timezone,
              currency: page.summary.paymentSummary.currency || "EUR",
              locale,
            }),
            periodFrom: periodFrom || undefined,
            periodTo: periodTo || undefined,
            reportingSource: labels.brandCloud,
            reportingScope: t.pdfDocuments.scopeOrganization,
          },
          labels,
          page,
        });
      }
    } finally {
      setExportingPdf(false);
    }
  }, [
    customer,
    data.error,
    data.incompatibleApi,
    data.loading,
    data.query,
    identity,
    locale,
    periodLabel,
    t,
  ]);

  const drawerLabels = React.useMemo(
    () => ({
      title: r.detailTitle,
      business: t.pdfDocuments.business,
      store: t.pdfDocuments.store,
      receipt: r.colReceiptNumber,
      date: r.colDate,
      time: r.colTime,
      customer: r.colCashier,
      payment: r.colPayment,
      fiscal: r.colFiscal,
      amount: r.colAmount,
      device: r.colDevice,
      status: r.colStatus,
      fiscalPending: r.fiscalPending,
      itemsTitle: r.itemsTitle,
      itemsEmpty: r.itemsEmpty,
      colProduct: r.colProduct,
      colQuantity: r.colQuantity,
      colUnitPrice: r.colUnitPrice,
      colLineTotal: r.colLineTotal,
      totalsTitle: r.totalsTitle,
      netTotal: r.netTotal,
      taxTotal: r.taxTotal,
      grossTotal: r.grossTotal,
      printStatsTitle: r.printStatsTitle,
      originalPrint: r.originalPrint,
      reprintCount: r.reprintCountLabel,
      lastPrintTime: r.lastPrintTime,
      reprintActor: r.reprintActorLabel,
      stationCode: r.stationCodeLabel,
      cashier: r.colCashier,
      cashierNotRecorded: r.cashierNotRecorded,
      discounts: t.orders.colDiscounts,
      vatBreakdownTitle: r.vatBreakdownTitle,
      vatBreakdownUnavailable: r.vatBreakdownUnavailable,
      vatAsRecorded: r.vatAsRecorded,
      vatLegacyNotice: r.vatLegacyNotice,
      issuerTitle: r.issuerTitle,
      issuerNotRecorded: r.issuerNotRecorded,
      issuerName: r.issuerName,
      issuerLegalName: r.issuerLegalName,
      issuerAddress: r.issuerAddress,
      issuerVatId: r.issuerVatId,
      issuerTaxNumber: r.issuerTaxNumber,
      issuerPhone: r.issuerPhone,
      issuerStation: r.issuerStation,
      issuerQueue: r.issuerQueue,
      issuerFooter: r.issuerFooter,
      historyTitle: r.historyTitle,
      historyEmpty: r.historyEmpty,
      sectionOverview: r.sectionOverview,
      sectionPos: r.sectionPos,
      sectionPayment: r.sectionPayment,
      sectionFiscal: r.sectionFiscal,
      sectionActivity: r.sectionActivity,
      sectionProducts: r.sectionProducts,
      sectionTotals: r.sectionTotals,
      printReceipt: r.printReceipt,
      paymentPending: t.orders.paymentPending,
      paymentPaid: t.orders.paymentPaid,
      close: r.detailClose,
      dash: t.labels.dash,
      statusActive: r.statusActive,
      statusRefunded: r.statusRefunded,
      statusPartialRefund: r.statusPartialRefund,
      statusVoided: r.statusVoided,
      refundedAmount: r.refundedAmount,
      remainingAmount: r.remainingAmount,
      currentPaymentMethod: r.currentPaymentMethod,
    }),
    [r, t],
  );

  return (
    <div className={`${portalPageShell()} dashboard-home receipts-center`}>
      <header className="portal-page-header">
        <div className="portal-page-header-copy">
          <h1 className={portalPageTitle(isLight)}>{r.title}</h1>
          <p className={portalPageSubtitle(isLight)}>{r.subtitle}</p>
        </div>
        <div className="portal-page-header-actions">
          <p className="portal-auto-refresh-hint">{r.autoRefreshHint}</p>
          <div className="portal-page-header-buttons">
            <button
              type="button"
              className={`portal-refresh-btn ${portalSecondaryCta(isLight)}`}
              disabled={data.loading || data.refreshing || exportingPdf}
              onClick={handleRefresh}
            >
              {data.refreshing ? r.refreshLoading : r.actionRefresh}
            </button>
            <PortalExportPdfButton
              label={r.actionExportPdf}
              loadingLabel={t.pdfDocuments.exporting}
              disabled={
                data.loading ||
                data.error ||
                data.incompatibleApi ||
                !receipts.hasReceipts
              }
              loading={exportingPdf}
              onClick={handleExportPdf}
              isLight={isLight}
            />
          </div>
        </div>
      </header>

      {receipts.financialUnavailableNotice ? (
        <p className="dashboard-text-muted" role="status">
          {receipts.financialUnavailableNotice}
        </p>
      ) : null}

      <ReceiptsSummary
        kpis={receipts.summary}
        loading={data.loading}
        isLight={isLight}
      />

      <DashboardFinanceOverview
        revenueTitle={t.dashboard.live.financeRevenueTitle}
        activityTitle={t.dashboard.live.financeActivityTitle}
        revenue={receipts.financeRevenue}
        activity={receipts.financeActivity}
        notes={receipts.financeNotes}
      />

      {receipts.posFinancialAvailable && receipts.paymentBreakdown.length > 0 ? (
        <PosPaymentOverview
          title={r.paymentSummaryTitle}
          columns={{
            original: t.dashboard.live.posPaymentOriginal,
            refunded: t.dashboard.live.posPaymentRefunded,
            adjusted: t.dashboard.live.posPaymentAdjusted,
          }}
          rows={receipts.paymentBreakdown}
          footnotes={receipts.paymentFootnotes}
        />
      ) : null}

      <ReceiptsFilters
        r={r}
        reports={t.reports}
        applied={data.query.period}
        pickerOpen={pickerOpen}
        draftFrom={draftFrom}
        draftTo={draftTo}
        draftError={draftError}
        paymentMethod={data.query.paymentMethod}
        status={data.query.status}
        search={data.query.search}
        sort={data.query.sort}
        onPresetChange={(period: ReportsPresetId) => {
          setPickerOpen(false);
          setDraftError(null);
          data.setQuery((prev) => ({ ...prev, period: { period }, page: 1 }));
        }}
        onCustomClick={() => {
          const draft = customPickerDraft(data.query.period);
          setPickerOpen(true);
          setDraftError(null);
          setDraftFrom(draft.from);
          setDraftTo(draft.to);
        }}
        onDraftFromChange={(value) => {
          setDraftFrom(value);
          setDraftError(null);
        }}
        onDraftToChange={(value) => {
          setDraftTo(value);
          setDraftError(null);
        }}
        onApply={() => {
          const result = applyCustomDraft(draftFrom, draftTo, t.reports);
          if (!result.ok) {
            setDraftError(result.error);
            return;
          }
          setDraftError(null);
          setPickerOpen(false);
          data.setQuery((prev) => ({
            ...prev,
            period: result.applied,
            page: 1,
          }));
        }}
        onCancel={() => {
          const draft = customPickerDraft(data.query.period);
          setPickerOpen(false);
          setDraftError(null);
          setDraftFrom(draft.from);
          setDraftTo(draft.to);
        }}
        onReset={() => {
          setPickerOpen(false);
          setDraftFrom("");
          setDraftTo("");
          setDraftError(null);
          data.setQuery((prev) => ({
            ...prev,
            period: DEFAULT_APPLIED_RECEIPTS_PERIOD,
            page: 1,
          }));
        }}
        onPaymentMethodChange={(paymentMethod) =>
          data.setQuery((prev) => ({ ...prev, paymentMethod, page: 1 }))
        }
        onStatusChange={(status) =>
          data.setQuery((prev) => ({ ...prev, status, page: 1 }))
        }
        onSearchChange={(search) => data.setQuery((prev) => ({ ...prev, search }))}
        onSortChange={(sort) =>
          data.setQuery((prev) => ({ ...prev, sort, page: 1 }))
        }
      />

      {currencyBanner ? (
        <p className="dashboard-text-muted" role="status">
          {currencyBanner}
        </p>
      ) : null}

      {showIncompatibleHero ? (
        <OrdersErrorState
          headline={r.unavailableHeadline}
          description={r.unavailableDescription}
          retryLabel={r.errorRetry}
          onRetry={() => data.reload()}
          isLight={isLight}
          loading={data.loading}
        />
      ) : null}

      {showErrorHero ? (
        <OrdersErrorState
          headline={r.errorHeadline}
          description={r.errorDescription}
          retryLabel={r.errorRetry}
          onRetry={() => data.reload()}
          isLight={isLight}
          loading={data.loading}
        />
      ) : null}

      {showEmptyHero ? (
        <ReceiptsEmptyState
          headline={r.emptyHeadline}
          description={r.emptyDescription}
          ctaLabel={r.emptyCta}
          release={release}
        />
      ) : null}

      <ReceiptsTable
        receipts={receipts.receipts}
        loading={data.loading}
        isLight={isLight}
        title={r.tableTitle}
        emptyLabel={r.tableEmpty}
        actionsLabel={r.colActions}
        actionView={r.actionView}
        actionPrint={r.actionPrint}
        onView={handleViewReceipt}
        onPrint={handlePrintRow}
        columns={{
          receiptNumber: r.colReceiptNumber,
          date: r.colDate,
          time: r.colTime,
          cashier: r.colCashier,
          payment: r.colPayment,
          amount: r.colAmount,
          refunded: r.refundedAmount,
          remaining: r.remainingAmount,
          status: r.colStatus,
          fiscal: r.colFiscal,
          printCount: r.colPrintCount,
          reprintCount: r.colReprintCount,
          lastEvent: r.colLastEvent,
        }}
      />

      {data.page?.pagination ? (
        <PortalPagination
          pagination={data.page.pagination}
          onPageChange={data.setPage}
          labels={{
            previous: r.paginationPrevious,
            next: r.paginationNext,
            pageOf: r.paginationPageOf,
            showing: r.paginationShowing,
          }}
        />
      ) : null}

      <ReceiptPortalDetailDrawer
        open={data.detailReceiptId !== null}
        fiscalConfig={fiscalConfig}
        detail={data.detail}
        detailLoading={data.detailLoading}
        events={receipts.events}
        printStats={receipts.printStats}
        refundSummary={receipts.refundSummary}
        identity={identity}
        labels={drawerLabels}
        locale={locale}
        timezone={data.page?.timezone ?? "Europe/Berlin"}
        isLight={isLight}
        onClose={() => {
          corrections.closeDetail();
          data.closeDetail();
        }}
        onPrint={() => {
          if (data.detailReceiptId) {
            void handlePrintReceipt(data.detailReceiptId);
          }
        }}
        correctionsSlot={
          <ReceiptCorrectionsSection
            loading={corrections.loading}
            error={corrections.error}
            totalCount={corrections.totalCount}
            corrections={corrections.corrections}
            locale={locale}
            timezone={data.page?.timezone ?? "Europe/Berlin"}
            pdfBusyId={pdfBusyId}
            pdfExportSupported={pdfExportSupported}
            onRetry={corrections.reload}
            onView={(eventId) => {
              void corrections.openDetail(eventId);
            }}
            onDownloadPdf={(eventId) => {
              void handleCorrectionPdf(eventId);
            }}
            labels={{
              title: r.correctionReceipts,
              count: r.correctionCount,
              empty: r.correctionEmpty,
              loading: r.correctionsLoading,
              retry: r.correctionsRetry,
              unavailable: r.documentUnavailable,
              partialRefund: r.partialRefund,
              finalRefund: r.finalRefund,
              unknownRefund: r.unknownRefund,
              refundedGross: r.refundedGross,
              refundedNet: r.refundedNet,
              refundedVat: r.refundedVat,
              viewCorrection: r.viewCorrection,
              downloadCorrectionPdf: r.downloadCorrectionPdf,
              pdfArabicLimitation: r.pdfArabicLimitation,
              dash: t.labels.dash,
            }}
          />
        }
      />
      <CorrectionReceiptDetailDrawer
        open={corrections.detailId !== null}
        correction={corrections.detail}
        loading={corrections.detailLoading}
        error={corrections.detailError}
        pdfError={pdfError}
        pdfBusy={pdfBusyId !== null}
        pdfExportSupported={pdfExportSupported}
        locale={locale}
        timezone={data.page?.timezone ?? "Europe/Berlin"}
        onClose={corrections.closeDetail}
        onRetry={() => {
          if (corrections.detailId) {
            void corrections.openDetail(corrections.detailId);
          }
        }}
        onDownloadPdf={() => {
          if (corrections.detailId) {
            void handleCorrectionPdf(corrections.detailId);
          }
        }}
        labels={{
          title: r.correctionReceipt,
          close: r.detailClose,
          retry: r.correctionsRetry,
          unavailable: r.documentUnavailable,
          pdfFailed: r.pdfGenerationFailed,
          downloadCorrectionPdf: r.downloadCorrectionPdf,
          pdfArabicLimitation: r.pdfArabicLimitation,
          loading: r.correctionsLoading,
          partialRefund: r.partialRefund,
          finalRefund: r.finalRefund,
          unknownRefund: r.unknownRefund,
          originalReceipt: r.originalReceipt,
          canonicalId: r.canonicalId,
          stableReference: r.stableReference,
          refundConfirmedAt: r.refundConfirmedAt,
          compactReference: r.compactReference,
          correctionItems: r.correctionItems,
          amountOnlyItems: r.amountOnlyItems,
          colProduct: r.colProduct,
          colQuantity: r.colQuantity,
          refundedGross: r.refundedGross,
          refundedNet: r.refundedNet,
          refundedVat: r.refundedVat,
          storedTaxRate: r.storedTaxRate,
          originalPaymentMethod: r.originalPaymentMethod,
          originalGross: r.originalGross,
          refundReason: r.refundReason,
          actor: r.correctionActor,
          ownerAuthorization: r.correctionOwnerAuthorization,
          refundDevice: r.refundDevice,
          historicalReconstruction: r.historicalReconstruction,
          legacyVatCorrection: r.legacyVatCorrection,
          incompleteInformation: r.incompleteInformation,
          payoutNotConfirmed: r.payoutNotConfirmed,
          payoutStatus: r.payoutStatus,
          unavailableValue: r.unavailableValue,
          dash: t.labels.dash,
        }}
      />
    </div>
  );
};

export default PortalReceiptsPage;
