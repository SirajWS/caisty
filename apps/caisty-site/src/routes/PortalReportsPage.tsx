import React from "react";
import { usePortalOutlet } from "./PortalLayout";
import { useTheme } from "../lib/theme";
import { useLanguage } from "../lib/LanguageContext";
import { getPortalTranslations } from "../lib/translations";
import { getPosReleaseConfig } from "../config/posConfig";
import { portalLocaleTag } from "../lib/portalLocale";
import { deriveReportsState } from "../lib/reports/deriveReportsState";
import { usePortalReportsData } from "../lib/reports/usePortalReportsData";
import {
  DEFAULT_APPLIED_REPORTS_PERIOD,
  appliedPeriodLabel,
  applyCustomDraft,
  customPickerDraft,
  type AppliedReportsPeriod,
  type ReportsPresetId,
} from "../lib/reports/reportsPeriod";
import { ReportsOverview } from "../components/reports/ReportsOverview";
import { ReportsBreakdowns } from "../components/reports/ReportsBreakdowns";
import { ReportsFilters } from "../components/reports/ReportsFilters";
import { ReportsEmptyState } from "../components/reports/ReportsEmptyState";
import { RevenueChart } from "../components/reports/RevenueChart";
import { HourlySalesChart } from "../components/reports/HourlySalesChart";
import { PaymentOverview } from "../components/orders/PaymentOverview";
import { TopProducts } from "../components/reports/TopProducts";
import { DashboardFinanceOverview } from "../components/dashboard/DashboardFinanceOverview";
import { PosPaymentOverview } from "../components/dashboard/PosPaymentOverview";
import { FinancialTaxOverview } from "../components/dashboard/FinancialTaxOverview";
import { readPortalPosFinancial } from "../lib/portal/posFinancial";
import { formatCurrencyExclusionBanner } from "../lib/portal/financialCurrencyScope";
import { TopEmployees } from "../components/reports/TopEmployees";
import { BusinessTrends } from "../components/reports/BusinessTrends";
import { OrdersErrorState } from "../components/orders/OrdersErrorState";
import { PortalExportPdfButton } from "../components/portal/PortalExportPdfButton";
import { buildReportsDocumentLabels } from "../lib/documents/documentLabels";
import { buildDocumentMeta, resolveDocumentIdentity } from "../lib/documents/documentMeta";
import {
  portalPageShell,
  portalPageSubtitle,
  portalPageTitle,
  portalSecondaryCta,
} from "../lib/portalUi";

const PortalReportsPage: React.FC = () => {
  const { customer } = usePortalOutlet();
  const { theme } = useTheme();
  const { language } = useLanguage();
  const t = getPortalTranslations(language);
  const r = t.reports;
  const o = t.orders;
  const isLight = theme === "light";

  const release = React.useMemo(() => getPosReleaseConfig(), []);
  const locale = portalLocaleTag(language);
  const [applied, setApplied] = React.useState<AppliedReportsPeriod>(
    DEFAULT_APPLIED_REPORTS_PERIOD,
  );
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [draftFrom, setDraftFrom] = React.useState("");
  const [draftTo, setDraftTo] = React.useState("");
  const [draftError, setDraftError] = React.useState<string | null>(null);
  const data = usePortalReportsData(customer, applied);

  const reports = React.useMemo(
    () => deriveReportsState({ data, t, locale }),
    [data, t, locale],
  );

  const periodLabel = appliedPeriodLabel(applied, r, locale);
  const hasSalesData = Boolean(data.reportsSummary?.hasSalesData);
  const showIncompatibleHero = !data.loading && data.incompatibleApi;
  const showErrorHero =
    !data.loading && data.error && !hasSalesData && !data.incompatibleApi;
  const showEmptyHero = !data.loading && !data.error && !hasSalesData;
  const mutedPlaceholders = showEmptyHero || data.loading;
  const syncHint = r.paymentEmptyHint;
  const fiscalHint = r.fiscalEmptyHint;
  const [exportingPdf, setExportingPdf] = React.useState(false);
  const currencyBanner = readPortalPosFinancial(data.reportsSummary?.posFinancial)
    ? formatCurrencyExclusionBanner({
        summary: data.reportsSummary,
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

  const buildExportInput = React.useCallback(async () => {
    const summary = data.reportsSummary;
    if (!summary) return null;
    const identity = await resolveDocumentIdentity(customer);
    const labels = buildReportsDocumentLabels(t);
    const appliedCustom =
      data.applied?.period === "custom" ? data.applied : null;
    const periodFrom =
      summary.posFinancial?.period?.fromInclusive ||
      summary.from ||
      appliedCustom?.from ||
      "";
    const periodTo =
      summary.posFinancial?.period?.toInclusive ||
      summary.to ||
      appliedCustom?.to ||
      "";
    return {
      meta: {
        ...buildDocumentMeta({
          identity,
          period: { label: periodLabel },
          generatedAt: new Date(),
          timezone: summary.timezone,
          currency: summary.financialCurrency || summary.overview.currency,
          locale,
        }),
        periodFrom: periodFrom || undefined,
        periodTo: periodTo || undefined,
        reportingSource: labels.reportingSourceCloud,
        reportingScope: labels.scopeOrganization,
      },
      labels,
      summary,
    };
  }, [customer, data.applied, data.reportsSummary, locale, periodLabel, t]);

  const handleExportPdf = React.useCallback(async () => {
    if (data.loading || data.error || data.incompatibleApi) return;
    setExportingPdf(true);
    try {
      const input = await buildExportInput();
      if (!input) return;
      const { exportReportsPdf } = await import("../lib/documents/reportsDocument");
      exportReportsPdf(input);
    } finally {
      setExportingPdf(false);
    }
  }, [buildExportInput, data.error, data.incompatibleApi, data.loading]);

  const handleExportCsv = React.useCallback(async () => {
    if (data.loading || data.error || data.incompatibleApi) return;
    setExportingPdf(true);
    try {
      const input = await buildExportInput();
      if (!input) return;
      const { exportReportsCsv } = await import("../lib/documents/reportsCsv");
      exportReportsCsv(input);
    } finally {
      setExportingPdf(false);
    }
  }, [buildExportInput, data.error, data.incompatibleApi, data.loading]);

  return (
    <div className={`${portalPageShell()} dashboard-home reports-center`}>
      <header className="portal-page-header">
        <div className="portal-page-header-copy">
          <h1 className={portalPageTitle(isLight)}>{r.title}</h1>
          <p className={portalPageSubtitle(isLight)}>{r.subtitle}</p>
        </div>
        <div className="portal-page-header-actions">
          <button
            type="button"
            className={`portal-refresh-btn ${portalSecondaryCta(isLight)}`}
            disabled={data.loading || exportingPdf}
            onClick={() => data.reload()}
          >
            {data.loading ? r.refreshLoading : r.actionRefresh}
          </button>
          <PortalExportPdfButton
            label={r.exportPdf}
            loadingLabel={t.pdfDocuments.exporting}
            disabled={
              data.loading ||
              data.error ||
              data.incompatibleApi ||
              !hasSalesData
            }
            loading={exportingPdf}
            onClick={handleExportPdf}
            isLight={isLight}
          />
          <button
            type="button"
            className={`portal-refresh-btn ${portalSecondaryCta(isLight)}`}
            disabled={
              data.loading ||
              data.error ||
              data.incompatibleApi ||
              !hasSalesData ||
              exportingPdf
            }
            onClick={handleExportCsv}
          >
            {r.exportCsv || "Export CSV"}
          </button>
        </div>
      </header>

      <ReportsFilters
        r={r}
        applied={applied}
        pickerOpen={pickerOpen}
        draftFrom={draftFrom}
        draftTo={draftTo}
        draftError={draftError}
        onPresetChange={(period: ReportsPresetId) => {
          setPickerOpen(false);
          setDraftError(null);
          setApplied({ period });
        }}
        onCustomClick={() => {
          const draft = customPickerDraft(applied);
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
          const result = applyCustomDraft(draftFrom, draftTo, r);
          if (!result.ok) {
            setDraftError(result.error);
            return;
          }
          setDraftError(null);
          setPickerOpen(false);
          setApplied(result.applied);
        }}
        onCancel={() => {
          const draft = customPickerDraft(applied);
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
          setApplied(DEFAULT_APPLIED_REPORTS_PERIOD);
        }}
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

      {reports.financeUnavailableHint ? (
        <p className="dashboard-text-muted" role="status">
          {reports.financeUnavailableHint}
        </p>
      ) : null}

      <ReportsOverview
        kpis={reports.overview}
        loading={data.loading}
        isLight={isLight}
        periodLabel={periodLabel}
        hideHints={showEmptyHero || showErrorHero}
      />

      <ReportsBreakdowns
        revenueBreakdown={reports.revenueBreakdown}
        orderBreakdown={reports.orderBreakdown}
        loading={data.loading}
        isLight={isLight}
      />

      <DashboardFinanceOverview
        revenueTitle={t.dashboard.live.financeRevenueTitle}
        activityTitle={t.dashboard.live.financeActivityTitle}
        revenue={reports.financeRevenue}
        activity={reports.financeActivity}
        notes={reports.financeNotes}
      />

      {showEmptyHero ? (
        <ReportsEmptyState
          headline={r.emptyHeadline}
          description={r.emptyDescription}
          ctaLabel={r.emptyCta}
          release={release}
        />
      ) : null}

      <RevenueChart
        title={r.revenueChartTitle}
        chart={reports.revenueChart}
        mutedPlaceholder={mutedPlaceholders}
      />

      {reports.posFinancialAvailable && reports.paymentBreakdown.length > 0 ? (
        <div className="orders-payment-summary-row">
          <PosPaymentOverview
            title={o.paymentSummaryTitle}
            columns={{
              original: t.dashboard.live.posPaymentOriginal,
              refunded: t.dashboard.live.posPaymentRefunded,
              adjusted: t.dashboard.live.posPaymentAdjusted,
            }}
            rows={reports.paymentBreakdown}
            footnotes={reports.paymentFootnotes}
          />
          <PaymentOverview
            payments={reports.onlinePaymentCards}
            title={o.onlinePaymentSummaryTitle}
            hint={hasSalesData ? undefined : o.paymentEmptyHint}
            infoHint={hasSalesData ? o.onlinePaymentSummaryInfo : undefined}
            revenueHeader={reports.onlineRevenueHeader}
            compact
          />
        </div>
      ) : null}

      {reports.showHourlySales ? (
        <HourlySalesChart
          data={reports.hourlySales}
          title={r.hourlySalesTitle}
          mutedPlaceholder={mutedPlaceholders}
        />
      ) : null}

      <TopProducts
        products={reports.topProducts}
        loading={data.loading}
        title={r.topProductsTitle}
        emptyLabel={r.topProductsEmpty}
        emptyHint={hasSalesData ? r.tableEmptyHint : undefined}
        rankingHint={
          hasSalesData
            ? [reports.rankingHint, r.nameGroupHint]
                .filter(Boolean)
                .join(" ")
            : undefined
        }
        compact
        columns={{
          rank: r.colRank,
          product: r.colProduct,
          originalQuantity: r.colOriginalQty,
          refundedQuantity: r.colRefundedQty,
          adjustedQuantity: r.colAdjustedQty,
          originalRevenue: r.colOriginalRevenue,
          refundedRevenue: r.colRefundedRevenue,
          adjustedRevenue: r.colAdjustedRevenue,
          share: r.colShare,
        }}
      />

      {reports.skuProducts.length > 0 ? (
        <TopProducts
          products={reports.skuProducts}
          loading={data.loading}
          title={r.skuIdentitiesTitle}
          emptyLabel={r.topProductsEmpty}
          rankingHint={reports.unattributedHint}
          columns={{
            rank: r.colRank,
            product: r.colProduct,
            sku: r.colSku,
            originalQuantity: r.colOriginalQty,
            refundedQuantity: r.colRefundedQty,
            adjustedQuantity: r.colAdjustedQty,
            originalRevenue: r.colOriginalRevenue,
            refundedRevenue: r.colRefundedRevenue,
            adjustedRevenue: r.colAdjustedRevenue,
            share: r.colShare,
          }}
        />
      ) : null}

      <TopEmployees
        employees={reports.topEmployees}
        loading={data.loading}
        title={r.topEmployeesTitle}
        emptyLabel={r.topEmployeesEmpty}
        emptyHint={r.employeeRefundAttributionUnavailable}
        columns={{
          employee: r.colEmployee,
          orders: r.colOrders,
          revenue: r.colRevenue,
          avgOrder: r.colAvgOrder,
        }}
      />

      <div className="live-dashboard-split">
        <FinancialTaxOverview
          title={r.taxesTitle}
          columns={{
            original: t.dashboard.live.taxOriginal,
            refunded: t.dashboard.live.taxRefunded,
            adjusted: t.dashboard.live.taxAdjusted,
          }}
          rows={reports.taxMatrix}
          hint={hasSalesData ? undefined : fiscalHint}
          footnote={
            hasSalesData
              ? [r.taxesPosOnlyNote, reports.taxFiscalNote]
                  .filter(Boolean)
                  .join(" ")
              : undefined
          }
          incomplete={reports.taxIncomplete}
          legacyNotice={reports.taxLegacyNotice}
        />
        <BusinessTrends
          trends={reports.trends}
          title={r.trendsTitle}
          hint={hasSalesData ? undefined : syncHint}
        />
      </div>
    </div>
  );
};

export default PortalReportsPage;
